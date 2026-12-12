/**
 * الغرض: يثبتُ `WR-92` على Redis حقيقيٍّ: حارسُ الإعادةِ الإنتاجيُّ (`SET NX EX`) يمنعُ
 *   إعادةَ حمولةِ «تسجيل الدخول بتيليجرام» عبرَ المسارِ الحقيقيِّ، وتحتَ سباقِ ستِّ
 *   مبادلاتٍ متوازيةٍ للحمولةِ نفسِها تصدرُ جلسةٌ واحدةٌ فقط.
 * الحالة: منفّذ فعلياً — 2026-12-13. يُتخطّى بلا نقطةِ Redis (مسجَّلٌ في `skip-registry.ts`).
 * ينتمي إلى: tests/real-redis
 */

import { describe, expect, it } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { createServer } from "../../apps/gateway/src/server.ts";
import { createMiniAppSessionIssuer } from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createRedisInitDataReplayGuard } from "../../packages/infrastructure/identity/redis-init-data-replay-guard.ts";
import {
  canonicalTelegramLoginPayload,
  createTelegramLoginWidgetVerifier,
  TELEGRAM_LOGIN_MAX_AGE_SECONDS,
} from "../../packages/infrastructure/identity/telegram-login-widget.ts";
import {
  assertRealRedisWhenRequired,
  createRealRedis,
  realRedisConfigured,
} from "../support/real-redis.ts";
import { FAKE_DRIVER_BOT_TOKEN } from "../support/telegram-init-data.ts";

assertRealRedisWhenRequired();

const ENABLED =
  process.env.UPSTASH_REDIS_REST_URL !== undefined &&
  process.env.UPSTASH_REDIS_REST_TOKEN !== undefined &&
  realRedisConfigured();

const suite = ENABLED ? describe : describe.skip;

function signed(id: number, nowSeconds: number): Record<string, string | number> {
  const fields: Record<string, string | number> = {
    id,
    first_name: "Replay",
    auth_date: nowSeconds - 5,
  };
  const check = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n");
  const secret = createHash("sha256").update(FAKE_DRIVER_BOT_TOKEN).digest();
  return { ...fields, hash: createHmac("sha256", secret).update(check).digest("hex") };
}

suite("WR-92 — منعُ إعادةِ «تسجيل الدخول بتيليجرام» على Redis حقيقيّ", () => {
  it("إعادةٌ متتابعةٌ تُرفَض، وسباقُ ستٍّ متوازيةٍ يُصدِرُ جلسةً واحدة", async () => {
    const scope = createRealRedis();
    const now = new Date();
    const nowSeconds = Math.floor(now.getTime() / 1000);
    let issued = 0;
    const issuer = createMiniAppSessionIssuer({ secret: "real-redis-login-secret-0123456789abcd" });
    const app = createServer({
      health: { now: () => now, startedAt: now, env: {} },
      webhook: { webhookSecret: "real-redis-secret", handler: { handle: async () => true } },
      sessionTelegramLogin: {
        exchange: {
          verifier: createTelegramLoginWidgetVerifier({
            bots: [{ name: "driver", token: FAKE_DRIVER_BOT_TOKEN }],
          }),
          issuer: {
            issue(proof, nowMs) {
              issued += 1;
              return issuer.issue(proof, nowMs);
            },
          },
          replayGuard: createRedisInitDataReplayGuard(scope.client),
          initDataMaxAgeSeconds: TELEGRAM_LOGIN_MAX_AGE_SECONDS,
          now: () => now,
        },
      },
    });
    const post = (body: unknown) =>
      app.request("/v1/session/telegram-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const track = (body: Record<string, string | number>) => {
      const canonical = canonicalTelegramLoginPayload(body) ?? "";
      scope.trackForeignKey(
        `initdata-replay:${createHash("sha256").update(canonical).digest("hex")}`,
      );
    };

    try {
      const base = 800_000_000 + Math.floor(Math.random() * 100_000_000);
      const first = signed(base, nowSeconds);
      track(first);
      expect((await post(first)).status).toBe(201);
      expect((await post(first)).status).toBe(401);
      expect(issued).toBe(1);

      const raced = signed(base + 1, nowSeconds);
      track(raced);
      const statuses = await Promise.all(Array.from({ length: 6 }, () => post(raced))).then((rs) =>
        rs.map((r) => r.status).sort(),
      );
      expect(statuses).toEqual([201, 401, 401, 401, 401, 401]);
      expect(issued).toBe(2);
    } finally {
      expect(await scope.cleanup()).toBe(0);
    }
  });
});
