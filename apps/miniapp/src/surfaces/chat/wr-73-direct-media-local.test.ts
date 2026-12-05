/**
 * الغرض: `WR-73` (ADR 0335، الخيار «أ») — وسائطُ المحادثةِ المباشرةِ تُجلَبُ بترويسةِ الجلسة ثمّ
 *   تُعرَضُ من نسخةٍ محلّيّة (`blob:`): الترويسةُ على الطلبَين، لا شبكةَ بلا جلسة، استردادُ الجلسةِ
 *   مرّةً، لا ترويسةَ لعنوانٍ غريب، ميزانيّةُ الذاكرةِ والإبطال، وعمرُ النسخة، ومحادثةُ الطلبِ كما هي.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 *
 * حدٌّ معلَن: `fetch` يُستبدَلُ في مكانِه — لا خادمَ ولا جهازَ حقيقيّ. قياسُ الذاكرةِ على الأجهزة
 * يدويٌّ (دليلُ WR-73).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ApiError, registerSessionRecovery } from "../../api/client.ts";
import { clearSession, setSession } from "../../identity/session.ts";
import { createDirectMediaLocal } from "./direct-media-local.ts";
import { directChatApi, productionChatApi } from "./order-chat-client.ts";

const TOKEN = `${"A".repeat(40)}.${"B".repeat(43)}`;
const MEDIA = `/v1/direct/media/${TOKEN}`;
const MiB = 1024 * 1024;

type Seen = { url: string; auth: string | null; accept: string | null };

function stubFetch(handler: (url: string, calls: number) => Response): {
  seen: Seen[];
  restore: () => void;
} {
  const original = globalThis.fetch;
  const seen: Seen[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const url = String(input);
    seen.push({ url, auth: headers.get("Authorization"), accept: headers.get("Accept") });
    return handler(url, seen.length);
  }) as unknown as typeof fetch;
  return { seen, restore: () => (globalThis.fetch = original) };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  clearSession();
  setSession({ accessToken: "tok", expiresAt: Date.now() + 60_000 });
});
afterEach(() => {
  clearSession();
  registerSessionRecovery(null);
});

describe("WR-73 — جلبُ الوسيطِ بالجلسة ثمّ نسخةٌ محلّيّة", () => {
  test("الطلبانِ بترويسةِ الجلسة، والعنصرُ يتلقّى `blob:` لا رابطَ البوّابة", async () => {
    const thread = crypto.randomUUID();
    const attachment = crypto.randomUUID();
    const f = stubFetch((url) =>
      url.endsWith(`/chat/attachments/${attachment}`)
        ? json(200, { url: MEDIA, expires_at: new Date().toISOString(), mime_type: "image/jpeg" })
        : new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
            status: 200,
            headers: { "Content-Type": "image/jpeg" },
          }),
    );
    try {
      const link = await directChatApi.attachmentUrl?.(thread, attachment);
      expect(f.seen.map((s) => s.url)).toEqual([
        `/v1/direct/${thread}/chat/attachments/${attachment}`,
        MEDIA,
      ]);
      expect(f.seen.every((s) => s.auth === "Bearer tok")).toBe(true);
      expect(f.seen[1]?.accept).toBe("*/*");
      expect(link?.url.startsWith("blob:")).toBe(true);
      expect(link?.url).not.toContain(TOKEN);
      expect(link?.mimeType).toBe("image/jpeg");
    } finally {
      f.restore();
    }
  });

  test("بلا جلسة: رفضٌ محلّيٌّ قبلَ الشبكة — لا طلبَ رابطٍ ولا بايتات", async () => {
    clearSession();
    const f = stubFetch(() => json(200, {}));
    try {
      const failure = await directChatApi
        .attachmentUrl?.(crypto.randomUUID(), crypto.randomUUID())
        .catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(ApiError);
      expect((failure as ApiError).status).toBe(401);
      expect(f.seen).toHaveLength(0);
    } finally {
      f.restore();
    }
  });

  test("انتهاءُ الجلسةِ عندَ جلبِ البايتات (401 `SESSION_EXPIRED`): استردادٌ واحدٌ ثمّ إعادةٌ بالرمزِ الجديد", async () => {
    let recoveries = 0;
    registerSessionRecovery(async () => {
      recoveries += 1;
      setSession({ accessToken: "tok2", expiresAt: Date.now() + 60_000 });
      return true;
    });
    let mediaCalls = 0;
    const f = stubFetch((url) => {
      if (!url.startsWith("/v1/direct/media/")) {
        return json(200, { url: MEDIA, expires_at: "", mime_type: "audio/webm" });
      }
      mediaCalls += 1;
      return mediaCalls === 1
        ? json(401, { ok: false, error: "SESSION_EXPIRED" })
        : new Response(new Uint8Array([1, 2]), { headers: { "Content-Type": "audio/webm" } });
    });
    try {
      const link = await directChatApi.attachmentUrl?.(crypto.randomUUID(), crypto.randomUUID());
      expect(recoveries).toBe(1);
      expect(f.seen.map((s) => s.auth)).toEqual(["Bearer tok", "Bearer tok", "Bearer tok2"]);
      expect(link?.url.startsWith("blob:")).toBe(true);
    } finally {
      f.restore();
    }
  });

  test("رابطٌ بغيرِ شكلِ `/v1/direct/media/` (عنوانٌ مطلقٌ أو مسارٌ آخر): لا تُرسَلُ الجلسةُ إليه", async () => {
    for (const bad of [
      `https://evil.example/v1/direct/media/${TOKEN}`,
      `//evil.example/v1/direct/media/${TOKEN}`,
      "/v1/me",
      `/v1/direct/media/${TOKEN}/../../me`,
    ]) {
      const f = stubFetch(() => json(200, { url: bad, expires_at: "", mime_type: "image/png" }));
      try {
        const failure = await directChatApi
          .attachmentUrl?.(crypto.randomUUID(), crypto.randomUUID())
          .catch((e: unknown) => e);
        expect(failure).toBeInstanceOf(Error);
        expect(f.seen).toHaveLength(1);
      } finally {
        f.restore();
      }
    }
  });

  test("محادثةُ الطلبِ لم تتغيّر: رابطُ البوّابةِ كما هو بطلبٍ واحد", async () => {
    const f = stubFetch(() =>
      json(200, {
        url: "https://cdn.example/x",
        expires_at: "2026-12-02T00:00:00Z",
        mime_type: "image/png",
      }),
    );
    try {
      const link = await productionChatApi.attachmentUrl?.(
        crypto.randomUUID(),
        crypto.randomUUID(),
      );
      expect(link?.url).toBe("https://cdn.example/x");
      expect(f.seen).toHaveLength(1);
    } finally {
      f.restore();
    }
  });
});

describe("WR-73 — ذاكرةُ النسخِ المحلّيّة", () => {
  function harness(budgetMiB = 48) {
    let clock = 1_000_000;
    let n = 0;
    const live = new Set<string>();
    const revoked: string[] = [];
    let downloads = 0;
    let refuse = false;
    const local = createDirectMediaLocal({
      fetchLink: async (_o, attachmentId) => {
        if (refuse) throw new ApiError(404, "ATTACHMENT_NOT_FOUND", "gone");
        return { url: MEDIA, mimeType: attachmentId.startsWith("v") ? "video/mp4" : "image/jpeg" };
      },
      fetchBytes: async () => {
        downloads += 1;
        return new Blob([new Uint8Array(20 * MiB)], { type: "video/mp4" });
      },
      createUrl: () => {
        n += 1;
        const url = `blob:test/${String(n)}`;
        live.add(url);
        return url;
      },
      revokeUrl: (url) => {
        live.delete(url);
        revoked.push(url);
      },
      now: () => clock,
      budgetBytes: budgetMiB * MiB,
    });
    return {
      local,
      live,
      revoked,
      downloads: () => downloads,
      tick: (ms: number) => (clock += ms),
      refuse: () => (refuse = true),
    };
  }

  test("ميزانيّةُ 48 MiB: فيديوهاتٌ بالحدِّ الأقصى (20 MiB) ⇒ اثنانِ محفوظانِ والأقدمُ يُبطَل", async () => {
    const h = harness();
    const a = await h.local.attachmentUrl("t", "v1");
    h.tick(10);
    await h.local.attachmentUrl("t", "v2");
    h.tick(10);
    await h.local.attachmentUrl("t", "v3");
    expect(h.local.heldBytes()).toBe(40 * MiB);
    expect(h.revoked).toEqual([a.url]);
    expect(h.live.size).toBe(2);
  });

  test("طلبانِ متزامنانِ للملفِّ نفسِه ⇒ تنزيلٌ واحد، وإعادةُ الاستعمالِ داخلَ 60 ث بلا شبكة", async () => {
    const h = harness();
    const [x, y] = await Promise.all([
      h.local.attachmentUrl("t", "v1"),
      h.local.attachmentUrl("t", "v1"),
    ]);
    expect(x.url).toBe(y.url);
    h.tick(59_000);
    expect((await h.local.attachmentUrl("t", "v1")).url).toBe(x.url);
    expect(h.downloads()).toBe(1);
  });

  test("بعدَ 60 ث: طلبٌ جديدٌ للخادم (يُعادُ فيه فحصُ العضويّةِ والحظر)، والنسخةُ القديمةُ تُبطَل", async () => {
    const h = harness();
    const first = await h.local.attachmentUrl("t", "v1");
    h.tick(60_001);
    const second = await h.local.attachmentUrl("t", "v1");
    expect(h.downloads()).toBe(2);
    expect(second.url).not.toBe(first.url);
    expect(h.revoked).toContain(first.url);
    expect(h.local.heldBytes()).toBe(20 * MiB);
  });

  test("رفضُ الخادمِ بعدَ انقضاءِ النسخة (حظرٌ أو انتهاء): لا تُعادُ النسخةُ القديمة وتُبطَلُ وتخرجُ من الذاكرة", async () => {
    const h = harness();
    const first = await h.local.attachmentUrl("t", "v1");
    h.tick(60_001);
    h.refuse();
    const failure = await h.local.attachmentUrl("t", "v1").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect(h.revoked).toContain(first.url);
    expect(h.local.heldBytes()).toBe(0);
  });

  test("لا تشغيلَ ولا تخزينَ دائم: الوحدةُ لا تنادي play ولا تكتبُ كوكيز أو localStorage", () => {
    const source = readFileSync(new URL("./direct-media-local.ts", import.meta.url), "utf8");
    const code = source.replace(/\/\*\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/\.play\(|autoplay|autoPlay/);
    expect(code).not.toMatch(/document\.cookie|localStorage|sessionStorage|indexedDB/);
  });
});
