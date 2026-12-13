/**
 * الغرض: يقيسُ `WR-92` — «تسجيل الدخول بتيليجرام» (Login Widget): التحقّقُ على الخادمِ من
 *   التوقيعِ (مفتاحُه `SHA256(bot_token)` كما في مواصفةِ تيليجرام) والطزاجةِ (`auth_date`)
 *   ومنعِ الإعادة، عبرَ المسارِ الحقيقيِّ `POST /v1/session/telegram-login` والمُصدِرِ الحقيقيّ.
 * الحالة: منفّذ فعلياً — 2026-12-13.
 * ينتمي إلى: tests/unit
 *
 * التوقيعُ في هذا الملفِّ يُحسَبُ **مستقلًّا** بـ`node:crypto` مباشرةً من نصِّ المواصفة،
 * لا بدالّةِ التوقيعِ في الموثِّق — وإلّا قاسَ الاختبارُ اتّساقَ الشيفرةِ مع نفسِها.
 */

import { describe, expect, it } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { createMemoryRateLimiter } from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { rateLimitPolicy } from "../../apps/gateway/src/rate-limit/policy.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import type { TelegramIdentityProof } from "../../packages/application/identity/ports.ts";
import { createMemoryInitDataReplayGuard } from "../../packages/infrastructure/identity/memory-init-data-replay-guard.ts";
import {
  createMiniAppSessionIssuer,
  readMiniAppSession,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import {
  canonicalTelegramLoginPayload,
  createTelegramLoginWidgetVerifier,
  signTelegramLoginPayload,
  TELEGRAM_LOGIN_MAX_AGE_SECONDS,
} from "../../packages/infrastructure/identity/telegram-login-widget.ts";
import { FAKE_DRIVER_BOT_TOKEN, FAKE_RIDER_BOT_TOKEN } from "../support/telegram-init-data.ts";

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const NOW = new Date("2027-01-15T10:00:00.000Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
const BOTS = [
  { name: "driver", token: FAKE_DRIVER_BOT_TOKEN },
  { name: "rider", token: FAKE_RIDER_BOT_TOKEN },
];

/** توقيعٌ مستقلٌّ حرفيًّا من المواصفة. */
function specHash(fields: Record<string, string | number>, botToken: string): string {
  const check = Object.keys(fields)
    .filter((k) => k !== "hash")
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n");
  const secret = createHash("sha256").update(botToken).digest();
  return createHmac("sha256", secret).update(check).digest("hex");
}

function payload(
  overrides: Record<string, string | number> = {},
  botToken = FAKE_DRIVER_BOT_TOKEN,
): Record<string, string | number> {
  const fields: Record<string, string | number> = {
    id: 424242,
    first_name: "Test",
    username: "tester",
    photo_url: "https://t.me/i/userpic/320/x.jpg",
    auth_date: NOW_SECONDS - 10,
    ...overrides,
  };
  return { ...fields, hash: specHash(fields, botToken) };
}

function verify(body: unknown, nowSeconds = NOW_SECONDS) {
  const canonical = canonicalTelegramLoginPayload(body);
  if (canonical === null) return { canonical: null } as const;
  return {
    canonical,
    result: createTelegramLoginWidgetVerifier({ bots: BOTS }).verify(canonical, nowSeconds),
  } as const;
}

function reasonOf(body: unknown, nowSeconds = NOW_SECONDS): string {
  const v = verify(body, nowSeconds);
  if (v.canonical === null) return "CANONICAL_REJECTED";
  return v.result.ok ? "OK" : v.result.error.reason;
}

describe("WR-92 — موثِّقُ أداةِ الدخول: المواصفةُ والرفض", () => {
  it("يقبلُ حمولةً موقَّعةً بمفتاحِ المواصفة ويُسمّي البوتَ الموقِّع", () => {
    const v = verify(payload());
    expect(v.canonical).not.toBeNull();
    if (v.canonical === null || !v.result.ok) throw new Error("expected ok");
    expect(v.result.value.telegramUserId).toBe("424242");
    expect(v.result.value.bot).toBe("driver");
    expect(v.result.value.username).toBe("tester");
    expect(verify(payload({}, FAKE_RIDER_BOT_TOKEN)).result?.ok && "rider").toBe("rider");
  });

  it("دالّةُ التوقيعِ المساعدةُ تطابقُ الحسابَ المستقلَّ من المواصفة", () => {
    const fields = { id: 1, auth_date: 2, first_name: "A" };
    expect(signTelegramLoginPayload(fields, FAKE_DRIVER_BOT_TOKEN)).toBe(
      specHash(fields, FAKE_DRIVER_BOT_TOKEN),
    );
  });

  it("يرفضُ توقيعًا معطوبًا وحقلًا معدَّلًا بعدَ التوقيعِ وحقلًا مُضافًا", () => {
    const good = payload();
    expect(reasonOf({ ...good, hash: "0".repeat(64) })).toBe("SIGNATURE_MISMATCH");
    expect(reasonOf({ ...good, id: 1 })).toBe("SIGNATURE_MISMATCH");
    expect(reasonOf({ ...good, username: "admin" })).toBe("SIGNATURE_MISMATCH");
    expect(reasonOf({ ...good, role: "admin" })).toBe("SIGNATURE_MISMATCH");
  });

  it("يرفضُ توقيعًا من بوتٍ غيرِ مُهيَّأ", () => {
    expect(reasonOf(payload({}, "333333:CC-unknown-bot"))).toBe("SIGNATURE_MISMATCH");
  });

  it("يرفضُ توقيعَ `initData` (مفتاحُ WebAppData) — لا خلطَ بين المخطَّطَين", () => {
    const fields = { id: 424242, auth_date: NOW_SECONDS - 10, first_name: "Test" };
    const check = Object.keys(fields)
      .sort()
      .map((k) => `${k}=${fields[k as keyof typeof fields]}`)
      .join("\n");
    const webAppSecret = createHmac("sha256", "WebAppData").update(FAKE_DRIVER_BOT_TOKEN).digest();
    const hash = createHmac("sha256", webAppSecret).update(check).digest("hex");
    expect(reasonOf({ ...fields, hash })).toBe("SIGNATURE_MISMATCH");
  });

  it("الطزاجة: قديمٌ ⇒ STALE، ومستقبليٌّ فوقَ الانحراف ⇒ IN_FUTURE، وعلى الحدِّ مقبول", () => {
    expect(reasonOf(payload({ auth_date: NOW_SECONDS - TELEGRAM_LOGIN_MAX_AGE_SECONDS - 1 }))).toBe(
      "AUTH_DATE_STALE",
    );
    expect(reasonOf(payload({ auth_date: NOW_SECONDS - TELEGRAM_LOGIN_MAX_AGE_SECONDS }))).toBe(
      "OK",
    );
    expect(reasonOf(payload({ auth_date: NOW_SECONDS + 61 }))).toBe("AUTH_DATE_IN_FUTURE");
    expect(reasonOf(payload({ auth_date: NOW_SECONDS + 60 }))).toBe("OK");
  });

  it("يرفضُ الحقولَ الناقصةَ والمشوّهة", () => {
    const { hash: _h, ...noHash } = payload();
    expect(reasonOf(noHash)).toBe("HASH_MISSING");
    expect(reasonOf({ ...payload(), hash: "XYZ" })).toBe("MALFORMED");
    const { auth_date: _a, ...noDate } = payload();
    expect(reasonOf(noDate)).toBe("AUTH_DATE_MISSING");
    expect(reasonOf(payload({ auth_date: "12abc" }))).toBe("AUTH_DATE_MALFORMED");
    const noId = payload();
    delete noId.id;
    noId.hash = specHash(
      Object.fromEntries(Object.entries(noId).filter(([k]) => k !== "hash")),
      FAKE_DRIVER_BOT_TOKEN,
    );
    expect(reasonOf(noId)).toBe("USER_MISSING");
    expect(reasonOf(payload({ id: "-5" }))).toBe("USER_MALFORMED");
    expect(reasonOf(payload({ id: 0 }))).toBe("USER_MALFORMED");
  });

  it("الصيغةُ القانونيّةُ ترفضُ غيرَ الكائنِ المسطَّح ومفاتيحَ غريبة", () => {
    for (const bad of [null, [], "x", 5, {}, { id: { nested: 1 } }, { id: [1] }, { ID: 1 }]) {
      expect(canonicalTelegramLoginPayload(bad)).toBeNull();
    }
    expect(canonicalTelegramLoginPayload({ id: 1.5 })).toBeNull();
    const many = Object.fromEntries(
      Array.from({ length: 17 }, (_, i) => [`k_${"a".repeat(i)}`, 1]),
    );
    expect(canonicalTelegramLoginPayload(many)).toBeNull();
  });

  it("الصيغةُ القانونيّةُ حتميّة: ترتيبُ المفاتيحِ لا يغيّرُها (فلا يتجاوزُ الحارسَ)", () => {
    const p = payload();
    const reversed = Object.fromEntries(Object.entries(p).reverse());
    expect(canonicalTelegramLoginPayload(reversed)).toBe(canonicalTelegramLoginPayload(p));
  });

  it("بلا بوتٍ مُهيَّأٍ يُغلِقُ ولا يقبل", () => {
    const canonical = canonicalTelegramLoginPayload(payload());
    if (canonical === null) throw new Error("canonical");
    const r = createTelegramLoginWidgetVerifier({ bots: [{ name: "driver", token: "" }] }).verify(
      canonical,
      NOW_SECONDS,
    );
    expect(r.ok ? "OK" : r.error.reason).toBe("NO_SIGNING_BOT_CONFIGURED");
  });
});

describe("WR-92 — المسارُ `POST /v1/session/telegram-login` تكامليًّا", () => {
  function harness(options: { exchange?: boolean; guardFails?: boolean; limited?: boolean } = {}) {
    const issuedFor: TelegramIdentityProof[] = [];
    const issuer = createMiniAppSessionIssuer({ secret: SESSION_SECRET });
    const guard = createMemoryInitDataReplayGuard(() => NOW);
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: {} },
      webhook: {
        webhookSecret: "test-webhook-secret-value",
        handler: { handle: async () => true },
      },
      sessionTelegramLogin: {
        ...(options.limited === true
          ? {
              limits: {
                perAddress: createMemoryRateLimiter(
                  rateLimitPolicy("POST", "/v1/session/telegram-login", "عنوانُ العميلِ"),
                  () => NOW.getTime(),
                ),
              },
            }
          : {}),
        ...(options.exchange === false
          ? {}
          : {
              exchange: {
                verifier: createTelegramLoginWidgetVerifier({ bots: BOTS }),
                issuer: {
                  issue(proof, nowMs) {
                    issuedFor.push(proof);
                    return issuer.issue(proof, nowMs);
                  },
                },
                replayGuard:
                  options.guardFails === true
                    ? {
                        consume: async () => ({
                          ok: false as const,
                          error: { kind: "STORE_UNAVAILABLE" as const, detail: "down" },
                        }),
                      }
                    : guard,
                initDataMaxAgeSeconds: TELEGRAM_LOGIN_MAX_AGE_SECONDS,
                now: () => NOW,
              },
            }),
      },
    });
    const post = (body: unknown, raw?: string) =>
      app.request("/v1/session/telegram-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: raw ?? JSON.stringify(body),
      });
    return { post, issuedFor };
  }

  it("حمولةٌ صالحةٌ ⇒ 201 بجلسةٍ يقرؤها قارئُ الجلسةِ نفسُه", async () => {
    const h = harness();
    const res = await h.post(payload());
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.telegramUserId).toBe("424242");
    expect(body.tokenType).toBe("Bearer");
    expect(JSON.stringify(body)).not.toContain("hash");
    const read = readMiniAppSession(String(body.accessToken), SESSION_SECRET, NOW.getTime());
    expect(read.ok && read.value.telegramUserId).toBe("424242");
  });

  it("إعادةُ الحمولةِ نفسِها ⇒ 401 ولا جلسةَ ثانية؛ وبترتيبِ مفاتيحَ آخرَ كذلك", async () => {
    const h = harness();
    const p = payload();
    expect((await h.post(p)).status).toBe(201);
    const replay = await h.post(p);
    expect(replay.status).toBe(401);
    expect(((await replay.json()) as { error: string }).error).toBe("INIT_DATA_REJECTED");
    const reordered = Object.fromEntries(Object.entries(p).reverse());
    expect((await h.post(reordered)).status).toBe(401);
    expect(h.issuedFor.length).toBe(1);
  });

  it("رفضُ التوقيعِ ⇒ 401 بلا إصدار؛ والقديمُ ⇒ 401 INIT_DATA_EXPIRED", async () => {
    const h = harness();
    const bad = await h.post({ ...payload(), hash: "a".repeat(64) });
    expect(bad.status).toBe(401);
    const stale = await h.post(payload({ auth_date: NOW_SECONDS - 3600 }));
    expect(stale.status).toBe(401);
    expect(((await stale.json()) as { error: string }).error).toBe("INIT_DATA_EXPIRED");
    expect(h.issuedFor.length).toBe(0);
  });

  it("جسمٌ مشوّه ⇒ 400؛ وكبيرٌ ⇒ 413", async () => {
    const h = harness();
    expect((await h.post(undefined, "{not json")).status).toBe(400);
    expect((await h.post([1, 2])).status).toBe(400);
    expect((await h.post({ id: { x: 1 } })).status).toBe(400);
    expect((await h.post(undefined, JSON.stringify({ id: "x".repeat(5000) }))).status).toBe(413);
    expect(h.issuedFor.length).toBe(0);
  });

  it("عجزُ حارسِ الإعادة ⇒ 503 إغلاقًا لا جلسة", async () => {
    const h = harness({ guardFails: true });
    const res = await h.post(payload());
    expect(res.status).toBe(503);
    expect(h.issuedFor.length).toBe(0);
  });

  it("بلا تبعيّاتِ المبادلة ⇒ 503 لا قبولٌ بلا تحقّق", async () => {
    const h = harness({ exchange: false });
    expect((await h.post(payload())).status).toBe(503);
  });

  it("الحدُّ بأرقامِ السِجلِّ نفسِها يُطبَّقُ فعليًّا: الطلبُ 31 من العنوانِ نفسِه ⇒ 429", async () => {
    const h = harness({ limited: true });
    const policy = rateLimitPolicy("POST", "/v1/session/telegram-login", "عنوانُ العميلِ");
    expect(policy.limit).toBe(30);
    for (let i = 0; i < policy.limit; i += 1) {
      expect((await h.post({ id: "x" })).status).toBe(400);
    }
    expect((await h.post(payload())).status).toBe(429);
    expect(h.issuedFor.length).toBe(0);
  });
});
