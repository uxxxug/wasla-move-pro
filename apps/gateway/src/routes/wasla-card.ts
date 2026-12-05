/**
 * الغرض: مسارا «بطاقةِ هويّتي» — `GET /v1/me/wasla-card` و`POST /v1/me/wasla-card/rotate`
 *   (`WR-62` · ADR 0325).
 * الحالة: منفّذ فعلياً — `WR-62` (المرحلة 1A، PR 2).
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts` عبرَ تركيبٍ اختياريّ، وشاشةُ «شبكتي» في التطبيقِ المصغَّر.
 *
 * ## الترتيب
 *
 * الجلسةُ والحسابُ والحجبُ (`401`/`403`/`404`) ← السرُّ (`503 WASLA_QR_UNAVAILABLE` للمصادَقِ
 * وحدَه، قبلَ أيِّ قراءةٍ للبطاقةِ أو تدوير) ← حدُّ المستخدمِ (`429`) ← القراءةُ أو التدويرُ
 * الذرّيّ. فغيرُ المصادَقِ يتلقّى `401` حتى عندَ غيابِ السرِّ: لا يُكشَفُ له شيءٌ عن تهيئةِ الخادم
 * (`WR-63`). والحدُّ **بعدَ** المصادقةِ لأنَّ مفتاحَه معرّفُ المستخدمِ المقروءُ من جلسةٍ موقَّعةٍ
 * منّا، لا عنوانٌ يُنتحَل.
 */

import { type Context, Hono } from "hono";
import {
  identifyNetworkViewer,
  readWaslaCard,
  rotateWaslaCard,
  type WaslaCardDeps,
  type WaslaCardPublicErrorCode,
} from "../../../../packages/application/identity/wasla-card.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { rateLimitRejection } from "../rate-limit/guard.ts";
import { bearerTokenFrom } from "./me.ts";

export interface WaslaCardRouteDependencies {
  /** غيابُها يُعطِّلُ المسارَينِ بـ503 ولا يجعلُهما يُجيبانِ بلا تحقّق. */
  readonly card?: WaslaCardDeps;
  readonly limits?: {
    readonly cardPerUser: RateLimiter;
    readonly rotatePerUser: RateLimiter;
  };
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

const STATUS_BY_ERROR: Readonly<Record<WaslaCardPublicErrorCode, 401 | 403 | 404 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_INVALID: 401,
  SESSION_EXPIRED: 401,
  SESSION_NOT_AVAILABLE: 503,
  ACCOUNT_BLOCKED: 403,
  PROFILE_NOT_AVAILABLE: 503,
  ACCOUNT_NOT_FOUND: 404,
  WASLA_CARD_NOT_FOUND: 404,
  WASLA_QR_UNAVAILABLE: 503,
  WASLA_CARD_STORE_NOT_AVAILABLE: 503,
};

/** `WASLA_QR_UNAVAILABLE` بجسمِ العقدِ حرفًا (`{ code }`) — بلا سببٍ ولا QR غيرِ موقَّع. */
function rejected(c: Context, error: WaslaCardPublicErrorCode) {
  if (error === "WASLA_QR_UNAVAILABLE") return c.json({ code: error }, 503);
  return c.json({ ok: false, error }, STATUS_BY_ERROR[error]);
}

export function createWaslaCardRoutes(deps: WaslaCardRouteDependencies): Hono {
  const app = new Hono();

  const serve = async (c: Context, mode: "read" | "rotate") => {
    const card = deps.card;
    if (card === undefined) {
      deps.log?.("wasla_card.route_disabled", {});
      return rejected(c, "SESSION_NOT_AVAILABLE");
    }
    const viewer = await identifyNetworkViewer(
      card.viewer,
      bearerTokenFrom(c.req.header("authorization")),
    );
    if (!viewer.ok) return rejected(c, viewer.error);
    const signer = card.signer();
    if (signer === null) {
      deps.log?.("wasla_card.qr_unavailable", { mode });
      return rejected(c, "WASLA_QR_UNAVAILABLE");
    }

    const limiter = mode === "read" ? deps.limits?.cardPerUser : deps.limits?.rotatePerUser;
    const decision = await limiter?.hit(`wasla-card-${mode}:${viewer.value.userId}`);
    const exceeded = rateLimitRejection(c, decision);
    if (exceeded !== null) return exceeded;

    const result =
      mode === "read"
        ? await readWaslaCard(card, signer, viewer.value)
        : await rotateWaslaCard(card, signer, viewer.value);
    if (!result.ok) return rejected(c, result.error);
    return c.json(result.value);
  };

  app.get("/v1/me/wasla-card", (c) => serve(c, "read"));
  app.post("/v1/me/wasla-card/rotate", (c) => serve(c, "rotate"));

  return app;
}
