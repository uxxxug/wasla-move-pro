/**
 * الغرض: مسارُ `POST /v1/session/telegram-login` — مبادلةُ حمولةِ «تسجيل الدخول بتيليجرام»
 *   (Login Widget) بجلسةٍ داخليّةٍ بعدَ تحقّقٍ على الخادمِ من التوقيعِ والطزاجةِ ومنعِ الإعادة.
 * الحالة: منفّذ فعلياً — البند `WR-92` (2026-12-13).
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts` عبرَ تركيبٍ اختياريّ.
 *
 * ## مصدرٌ واحدٌ للجلسات
 *   المبادلةُ هيَ `exchangeTelegramSession` نفسُها التي يمرُّ بها `initData`، بمُصدِرِ الجلسةِ
 *   وسلسلةِ التجديدِ وحارسِ الإعادةِ أنفسِها؛ الفرقُ الوحيدُ الموثِّقُ (`telegram-login-widget.ts`).
 *   فلا نوعَ جلسةٍ ثانٍ ولا صلاحيّاتٍ مختلفة: هويّةُ تيليجرامَ المُثبَتةُ نفسُها، وما تفعلُه
 *   الجلسةُ بعدَ ذلك تقرّرُه الحساباتُ في Move Pro لا هذا المسار.
 *
 * ## ما لا يفعلُه عن قصد
 *   ــ لا يقرأُ حقلَ هويّةٍ خارجَ الحمولةِ الموقَّعة، ولا يُنشئُ حسابًا ولا يربطُ هويّةً بـCore.
 *   ــ لا يُسجِّلُ الحمولةَ ولا `hash` ولا الرمزَ المُصدَر.
 *   ــ غيابُ الموثِّقِ أو المُصدِرِ ⇒ `503` لا قبولٌ بلا تحقّق.
 */

import { type Context, Hono } from "hono";
import {
  type ExchangeTelegramSessionDeps,
  exchangeTelegramSession,
} from "../../../../packages/application/identity/exchange-telegram-session.ts";
import { canonicalTelegramLoginPayload } from "../../../../packages/infrastructure/identity/telegram-login-widget.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";
import { bootstrapReads, type SessionTelegramDependencies } from "./session-telegram.ts";
import { readBounded } from "./telegram-webhook.ts";

export const SESSION_TELEGRAM_LOGIN_PATH = "/v1/session/telegram-login";
/** الحمولةُ سبعةُ حقولٍ قصيرة؛ وما تجاوزَ 4KB ليس أداةَ دخول. */
export const SESSION_TELEGRAM_LOGIN_MAX_BYTES = 4 * 1024;

export interface SessionTelegramLoginDependencies {
  /** تبعيّاتُ المبادلةِ بموثِّقِ أداةِ الدخول — غيابُها يعطّلُ المسارَ بـ503. */
  readonly exchange?: ExchangeTelegramSessionDeps;
  readonly limits?: { readonly perAddress: RateLimiter };
  readonly bootstrap?: SessionTelegramDependencies["bootstrap"];
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

function rejected(c: Context, error: string, status: 400 | 401 | 413 | 503) {
  return c.json({ ok: false, error }, status);
}

export function createSessionTelegramLoginRoutes(deps: SessionTelegramLoginDependencies): Hono {
  const app = new Hono();

  app.post(SESSION_TELEGRAM_LOGIN_PATH, async (c) => {
    const exceeded = rateLimitRejection(
      c,
      await deps.limits?.perAddress.hit(
        `session-telegram-login:${clientAddress(c.req.header("x-forwarded-for"))}`,
      ),
    );
    if (exceeded !== null) return exceeded;

    if (deps.exchange === undefined) {
      deps.log?.("session.telegram_login_route_disabled", {});
      return rejected(c, "SESSION_NOT_CONFIGURED", 503);
    }

    const declaredLength = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declaredLength) && declaredLength > SESSION_TELEGRAM_LOGIN_MAX_BYTES) {
      return rejected(c, "PAYLOAD_TOO_LARGE", 413);
    }
    const raw = await readBounded(c.req.raw.body, SESSION_TELEGRAM_LOGIN_MAX_BYTES);
    if (raw === null) return rejected(c, "PAYLOAD_TOO_LARGE", 413);

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return rejected(c, "INVALID_JSON", 400);
    }
    const canonical = canonicalTelegramLoginPayload(body);
    if (canonical === null) return rejected(c, "INVALID_BODY", 400);

    const result = await exchangeTelegramSession({ initData: canonical }, deps.exchange);
    if (!result.ok) {
      if (
        result.error.code === "SESSION_ISSUE_FAILED" ||
        result.error.code === "REPLAY_GUARD_UNAVAILABLE"
      ) {
        return rejected(c, result.error.publicCode, 503);
      }
      if (result.error.publicCode === "INIT_DATA_MALFORMED") {
        return rejected(c, "INIT_DATA_MALFORMED", 400);
      }
      if (result.error.publicCode === "INIT_DATA_MISSING") {
        return rejected(c, "INIT_DATA_MISSING", 400);
      }
      return rejected(c, result.error.publicCode, 401);
    }

    const embedded = await bootstrapReads(deps.bootstrap, result.value.session.accessToken);
    return c.json(
      {
        ok: true,
        ...embedded,
        accessToken: result.value.session.accessToken,
        tokenType: result.value.session.tokenType,
        expiresAtMs: result.value.session.expiresAtMs,
        expiresInSeconds: result.value.session.expiresInSeconds,
        telegramUserId: result.value.proof.telegramUserId,
        ...(result.value.refresh === undefined
          ? {}
          : {
              refreshToken: result.value.refresh.refreshToken,
              refreshExpiresAtMs: result.value.refresh.refreshExpiresAtMs,
              refreshExpiresInSeconds: result.value.refresh.refreshExpiresInSeconds,
              absoluteExpiresAtMs: result.value.refresh.absoluteExpiresAtMs,
            }),
      },
      201,
    );
  });

  return app;
}
