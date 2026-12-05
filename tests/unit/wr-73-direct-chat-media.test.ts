/**
 * الغرض: `WR-73` (ADR 0335) — وسائطُ المحادثةِ المباشرة بلا قاعدة:
 *   ١. الحدودُ الأضيق: فيديو فوقَ 30 ثانية يُرفَضُ هنا ويُقبَلُ في محادثةِ الطلب، والمستندُ ليسَ نوعًا.
 *   ٢. رابطُ القراءة: موقَّعٌ يحملُ مسارَه والطرفَ الذي صدرَ له، وسقفُ عمرِه 120 ثانية في الشيفرة.
 *      قدرةُ وصولٍ لحاملِها (bearer) — لا يثبتُ هويّةَ الفاتح؛ انظر ADR 0335.
 *   ٣. عزلُ الدلو: لا يُقبَلُ دلوُ محادثةِ الطلبِ ولا دلوُ وثائقِ السائق.
 *   ٤. مخزنُ الكائنات: 404 عندَ الحذفِ نجاح، والمسارُ خارجَ `direct/` مرفوض.
 *   ٥. المكنسة: فشلُ ملفٍّ لا يُتِمُّه ولا يوقفُ غيرَه.
 *   ٦. محوُ الحساب: الدمجُ يوجِّهُ الحذفَ والإتمامَ بوسمِ كلِّ عنصرٍ إلى المخزنِ الذي التقطَه، بلا حالةٍ مشتركة.
 *   ٧. السجلّات: الاستبقاءُ ذاتيٌّ للمرفقاتِ وحدَها، والنصوصُ والمكالماتُ معلّقةُ القرار.
 *   ٨. سلامةُ القيادة: لا تشغيلَ تلقائيّ، وبوابةُ السائقِ في المحادثةِ المباشرة.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { sweepDirectChatMedia } from "../../apps/workers/src/jobs/sweep-direct-chat-media.ts";
import { DIRECT_CHAT_MEDIA_POLICY } from "../../packages/application/messaging/direct-chat-media.ts";
import type { ErasureChatMediaPurgeDeps } from "../../packages/application/privacy/erasure-media-purge.ts";
import { inspectChatMedia } from "../../packages/domain/messaging/chat-media.ts";
import {
  DIRECT_CHAT_MEDIA_LIMITS,
  directChatMediaExpiry,
  inspectDirectChatMedia,
} from "../../packages/domain/messaging/direct-chat-media.ts";
import { createDirectChatMediaLinks } from "../../packages/infrastructure/messaging/direct-chat-media-link.ts";
import { combineErasureChatMediaPurge } from "../../packages/infrastructure/privacy/erasure-media-purge-store.ts";
import {
  directChatMediaEnabled,
  HttpDirectChatMediaObjectStore,
  readDirectChatMediaBucket,
} from "../../packages/infrastructure/storage/direct-chat-media-object-store.ts";
import { TABLE_ERASURE } from "../../packages/shared/config/erasure-policy.ts";
import {
  RETENTION_CLASSES,
  TABLE_RETENTION,
} from "../../packages/shared/config/retention-policy.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const ROOT = new URL("../../", import.meta.url);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`tests/fixtures/chat-media/${name}`, ROOT)));
const text = (path: string) => readFileSync(new URL(path, ROOT), "utf8");

const THREAD = "11111111-2222-4333-8444-555555555555";
const ATTACH = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const PATH = `direct/${THREAD}/${ATTACH}`;
const SECRET = "unit-test-secret-not-real-0123456789abcdef";

describe("WR-73 — الحدودُ الأضيقُ للمحادثةِ المباشرة", () => {
  it("فيديو 40 ثانية: مقبولٌ في محادثةِ الطلب، مرفوضٌ هنا بالمدّة", () => {
    const bytes = fixture("clip-40s.mp4");
    expect(inspectChatMedia({ kind: "video", bytes }).ok).toBe(true);
    expect(inspectDirectChatMedia({ kind: "video", bytes })).toEqual({
      ok: false,
      reason: "duration",
    });
  });

  it("المقطعُ القصيرُ والصورةُ والصوتُ تُقبَل، والصورةُ تُنظَّفُ من GPS", () => {
    expect(inspectDirectChatMedia({ kind: "video", bytes: fixture("video.mp4") }).ok).toBe(true);
    expect(inspectDirectChatMedia({ kind: "voice", bytes: fixture("voice.webm") }).ok).toBe(true);
    const photo = inspectDirectChatMedia({ kind: "image", bytes: fixture("photo-gps.jpg") });
    expect(photo.ok).toBe(true);
    if (photo.ok) expect(Buffer.from(photo.bytes).includes(Buffer.from("GPS"))).toBe(false);
  });

  it("ما فوقَ 20 MiB يُرفَضُ قبلَ الفحص، والنوعُ المُدّعى لا يغلبُ البصمة", () => {
    const big = new Uint8Array(DIRECT_CHAT_MEDIA_LIMITS.videoMaxBytes + 1);
    expect(inspectDirectChatMedia({ kind: "video", bytes: big })).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(inspectDirectChatMedia({ kind: "voice", bytes: fixture("photo-gps.jpg") }).ok).toBe(
      false,
    );
  });

  it("الاستبقاءُ 30 يومًا من الرفع، والقدرةُ المعلنةُ تطابقُ الحدود", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    expect(directChatMediaExpiry(at).toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(DIRECT_CHAT_MEDIA_LIMITS.videoMaxMs).toBe(30_000);
    expect(DIRECT_CHAT_MEDIA_LIMITS.retentionDays).toBe(30);
    expect(JSON.stringify(DIRECT_CHAT_MEDIA_POLICY)).not.toMatch(/document|file/i);
  });
});

describe("WR-73 — رابطُ القراءةِ المقيَّد", () => {
  let clock = 1_800_000_000_000;
  const links = createDirectChatMediaLinks({ secret: SECRET, now: () => clock });
  const tokenOf = (url: string) => url.slice("/v1/direct/media/".length);

  it("يُصدَرُ نسبيًّا ويُتحقَّقُ منه بقارئِه ومسارِه", () => {
    const issued = links.issue({ objectPath: PATH, readerTelegramUserId: "42", ttlSeconds: 120 });
    expect(issued?.url.startsWith("/v1/direct/media/")).toBe(true);
    expect(issued?.url).not.toContain(PATH);
    const claims = links.verify(tokenOf(issued?.url ?? ""));
    expect(claims).toMatchObject({
      objectPath: PATH,
      threadId: THREAD,
      attachmentId: ATTACH,
      readerTelegramUserId: "42",
    });
  });

  it("سقفُ العمر 120 ثانية مهما طُلِب، وبعدَ الانتهاءِ لا يُقبَل", () => {
    const issued = links.issue({
      objectPath: PATH,
      readerTelegramUserId: "42",
      ttlSeconds: 86_400,
    });
    expect(issued?.expiresAtEpochMs).toBe(clock + 120_000);
    const token = tokenOf(issued?.url ?? "");
    clock += 120_001;
    expect(links.verify(token)).toBeNull();
  });

  it("التزويرُ والسرُّ الغريبُ والمسارُ والقارئُ الخاطئانِ كلُّها `null`", () => {
    const issued = links.issue({ objectPath: PATH, readerTelegramUserId: "42", ttlSeconds: 60 });
    const token = tokenOf(issued?.url ?? "");
    const [payload, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(
      JSON.stringify({ v: 1, p: PATH, u: "43", e: clock + 60_000 }),
    ).toString("base64url");
    expect(links.verify(`${forged}.${sig}`)).toBeNull();
    expect(links.verify(`${payload}.${sig.slice(0, -2)}AA`)).toBeNull();
    const foreign = createDirectChatMediaLinks({ secret: `${SECRET}-other`, now: () => clock });
    expect(foreign.verify(token)).toBeNull();
    expect(links.verify("x".repeat(700))).toBeNull();
    expect(links.verify("no-dot")).toBeNull();
    expect(
      links.issue({ objectPath: "order/x/y", readerTelegramUserId: "42", ttlSeconds: 60 }),
    ).toBeNull();
    expect(
      links.issue({ objectPath: PATH, readerTelegramUserId: "abc", ttlSeconds: 60 }),
    ).toBeNull();
  });
});

describe("WR-73 — عزلُ الدلوِ والمخزن", () => {
  it("المفتاحُ الصريحُ وحدَه يفتح، ولا يُقبَلُ دلوُ الطلبِ ولا الوثائق", () => {
    expect(directChatMediaEnabled({ DIRECT_CHAT_MEDIA: "enabled" })).toBe(true);
    expect(directChatMediaEnabled({ DIRECT_CHAT_MEDIA: "true" })).toBe(false);
    expect(directChatMediaEnabled({})).toBe(false);
    expect(readDirectChatMediaBucket({})).toBe("direct-chat-media");
    expect(readDirectChatMediaBucket({ DIRECT_CHAT_MEDIA_BUCKET: "order-chat-media" })).toBeNull();
    expect(readDirectChatMediaBucket({ DIRECT_CHAT_MEDIA_BUCKET: "driver-documents" })).toBeNull();
    expect(
      readDirectChatMediaBucket({
        DIRECT_CHAT_MEDIA_BUCKET: "x-chat",
        ORDER_CHAT_MEDIA_BUCKET: "x-chat",
      }),
    ).toBeNull();
  });

  it("404 عندَ الحذفِ نجاح، و5xx فشل، والمسارُ الغريبُ لا يُرسَلُ أصلًا", async () => {
    const calls: string[] = [];
    let status = 404;
    const store = new HttpDirectChatMediaObjectStore({
      baseUrl: "https://storage.invalid",
      secretKey: "k",
      bucket: "direct-chat-media",
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(
          `${init?.method} ${String(url)} ${init?.headers ? JSON.stringify(init.headers) : ""}`,
        );
        return new Response(null, { status });
      },
    } as never);
    expect((await store.remove([PATH])).ok).toBe(true);
    status = 503;
    expect(await store.remove([PATH])).toEqual(err("STORE_UNAVAILABLE"));
    expect(await store.remove(["chat/x/y"])).toEqual(err("STORE_PATH_INVALID"));
    status = 206;
    await store.read({ objectPath: PATH, range: "bytes=0-99" });
    expect(calls.at(-1)).toContain("/storage/v1/object/authenticated/direct-chat-media/");
    expect(calls.at(-1)).toContain('"range":"bytes=0-99"');
    expect(calls.join("\n")).not.toContain("/object/sign/");
    expect(calls).toHaveLength(3);
  });
});

describe("WR-73 — المكنسةُ والمحو", () => {
  it("فشلُ ملفٍّ يُعَدُّ ويُؤجَّلُ برمزِه، والناجحُ يُتَم", async () => {
    const completed: string[][] = [];
    const failed: Array<[readonly string[], string]> = [];
    const report = await sweepDirectChatMedia({
      claim: async () => [
        { id: "a", objectPath: "p-a", reason: "retention" },
        { id: "b", objectPath: "p-b", reason: "message_gone" },
        { id: "c", objectPath: "p-c", reason: "orphan_pending" },
      ],
      remove: async ([path]) => (path === "p-b" ? err("STORE_UNAVAILABLE") : ok(undefined)),
      complete: async (ids) => {
        completed.push([...ids]);
      },
      fail: async (ids, code) => {
        failed.push([ids, code]);
      },
    });
    expect(report.ok && report.value).toEqual({
      claimed: 3,
      removed: 2,
      failed: 1,
      byReason: { orphan_pending: 1, message_gone: 1, retention: 1 },
    });
    expect(completed).toEqual([["a", "c"]]);
    expect(failed).toEqual([[["b"], "STORE_UNAVAILABLE"]]);
  });

  it("خطأٌ غيرُ مصنَّفٍ لا يتسرّبُ نصُّه", async () => {
    const failed: string[] = [];
    await sweepDirectChatMedia({
      claim: async () => [{ id: "a", objectPath: "p", reason: "retention" }],
      remove: async () => err("connect ECONNREFUSED 10.0.0.1"),
      complete: async () => undefined,
      fail: async (_ids, code) => {
        failed.push(code);
      },
    });
    expect(failed).toEqual(["STORE_FAILED"]);
  });

  it("دمجُ مخزنَي المحو: الدفعةُ من أوّلِ مخزنٍ غيرِ فارغ، والحذفُ والإتمامُ إليه وحدَه", async () => {
    const log: string[] = [];
    const part = (name: string, items: number): ErasureChatMediaPurgeDeps => ({
      claim: async () =>
        Array.from({ length: items }, (_, i) => ({
          id: `${name}${i}`,
          objectPath: `${name}/p${i}`,
        })),
      remove: async (paths) => {
        log.push(`${name}:remove:${paths.join(",")}`);
        return ok(undefined);
      },
      complete: async (_u, ids) => {
        log.push(`${name}:complete:${ids.join(",")}`);
      },
    });
    const purge = combineErasureChatMediaPurge([part("order", 0), part("direct", 2)]);
    const items = await purge.claim("u", 10);
    expect(items.map((i) => i.id)).toEqual(["1|direct0", "1|direct1"]);
    expect((await purge.remove(items.map((i) => i.objectPath))).ok).toBe(true);
    await purge.complete(
      "u",
      items.map((i) => i.id),
    );
    // مسارٌ بلا وسم، أو دفعةٌ تخلطُ مخزنَين، أو رقمٌ خارجَ المدى: لا حذفَ ولا إتمام.
    expect(await purge.remove(["order/p0"])).toEqual(err("BATCH_MISMATCH"));
    expect(await purge.remove(["0|order/p0", "1|direct/p0"])).toEqual(err("BATCH_MISMATCH"));
    expect(await purge.remove(["7|direct/p0"])).toEqual(err("BATCH_MISMATCH"));
    await expect(purge.complete("u", ["0|a", "1|b"])).rejects.toThrow("BATCH_MISMATCH");
    expect(log).toEqual(["direct:remove:direct/p0,direct/p1", "direct:complete:direct0,direct1"]);
  });

  it("محوانِ متزامنانِ بلا حالةٍ مشتركة: كلٌّ يحذفُ ملفّاتِ صاحبِه ويُتِمُّ دفعتَه وحدَها", async () => {
    // تشابكٌ حتميّ: (أ) يلتقطُ، ثمّ (ب) يلتقطُ، ثمّ (أ) يحذفُ ويُتِمّ، ثمّ (ب) — كانَ هذا يُفشِلُ
    // (أ) بـBATCH_MISMATCH حينَ كانت «آخرُ دفعة» حالةً مشتركة.
    const log: string[] = [];
    const owned: Record<string, Record<string, string[]>> = {
      order: { A: ["order/A1"], B: [] },
      direct: { A: ["direct/A1"], B: ["direct/B1", "direct/B2"] },
    };
    const part = (name: string): ErasureChatMediaPurgeDeps => ({
      claim: async (userId) =>
        (owned[name]?.[userId] ?? []).map((path) => ({ id: `${path}#id`, objectPath: path })),
      remove: async (paths) => {
        log.push(`${name}:remove:${paths.join(",")}`);
        return ok(undefined);
      },
      complete: async (userId, ids) => {
        log.push(`${name}:complete:${userId}:${ids.join(",")}`);
        const list = owned[name]?.[userId] ?? [];
        owned[name] = { ...owned[name], [userId]: list.filter((p) => !ids.includes(`${p}#id`)) };
      },
    });
    const purge = combineErasureChatMediaPurge([part("order"), part("direct")]);
    const a = await purge.claim("A", 10);
    const b = await purge.claim("B", 10);
    expect((await purge.remove(a.map((i) => i.objectPath))).ok).toBe(true);
    await purge.complete(
      "A",
      a.map((i) => i.id),
    );
    expect((await purge.remove(b.map((i) => i.objectPath))).ok).toBe(true);
    await purge.complete(
      "B",
      b.map((i) => i.id),
    );
    expect(log).toEqual([
      "order:remove:order/A1",
      "order:complete:A:order/A1#id",
      "direct:remove:direct/B1,direct/B2",
      "direct:complete:B:direct/B1#id,direct/B2#id",
    ]);
    // ثمّ الجولةُ التالية لـ(أ): مخزنُ المباشرة.
    const a2 = await purge.claim("A", 10);
    expect((await purge.remove(a2.map((i) => i.objectPath))).ok).toBe(true);
    await purge.complete(
      "A",
      a2.map((i) => i.id),
    );
    expect(log.slice(4)).toEqual(["direct:remove:direct/A1", "direct:complete:A:direct/A1#id"]);
    expect(await purge.claim("A", 10)).toEqual([]);
    expect(await purge.claim("B", 10)).toEqual([]);
  });
});

describe("WR-73 — السجلّاتُ وسلامةُ القيادة", () => {
  it("الثلاثونَ يومًا للمرفقاتِ وحدَها؛ النصوصُ والمكالماتُ تبقى معلّقة", () => {
    expect(TABLE_RETENTION.direct_chat_attachments).toBe(RETENTION_CLASSES.selfGoverned);
    for (const table of ["direct_threads", "direct_messages", "direct_calls"]) {
      expect(TABLE_RETENTION[table]).toBe(RETENTION_CLASSES.pendingDecision);
    }
    expect(TABLE_ERASURE.direct_chat_attachments).toBeDefined();
  });

  it("السائقُ يمرُّ ببوابةِ السلامةِ في المحادثةِ المباشرة، ولا تشغيلَ تلقائيًّا للوسائط", () => {
    expect(text("apps/miniapp/src/surfaces/driver/clients/ClientsScreen.tsx")).toContain(
      "chatLabels={driverChatLabels(t)}",
    );
    expect(text("apps/miniapp/src/surfaces/driver/job/driver-chat-labels.ts")).toContain(
      "driverSafetyGate:",
    );
    expect(text("apps/miniapp/src/surfaces/chat/ChatMedia.tsx")).not.toMatch(
      /\bautoPlay\b|autoplay=/,
    );
    const client = text("apps/miniapp/src/surfaces/chat/order-chat-client.ts");
    const direct = client.slice(client.indexOf("export const directChatApi"));
    expect(direct).toMatch(/uploadMedia/);
    expect(direct).toMatch(/attachmentUrl/);
  });
});
