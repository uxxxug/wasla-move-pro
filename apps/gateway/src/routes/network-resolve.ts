/**
 * الغرض: مسارُ `POST /v1/network/resolve` — معاينةُ حسابٍ بمعرّفِ وصلةَ أو برمزِ QR
 *   (`WR-62` · ADR 0325). معاينةٌ مقروءةٌ فقط: لا يكتبُ علاقةً ولا يتطلّبُ هجرة.
 * الحالة: منفّذ فعلياً — `WR-62` (المرحلة 1A، PR 2).
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts` عبرَ تركيبٍ اختياريّ، وشاشتا «شبكتي».
 *
 * ## الحدّانِ — حدٌّ حقيقيٌّ واحدٌ لكلِّ بُعد
 *
 * - **العنوان** (`60` في الدقيقة): **قبلَ** المصادقةِ — يردُّ الاندفاعَ قبلَ أن يُستهلَكَ تحقّقُ
 *   توقيعِ الجلسة.
 * - **المستخدم** (`100` في الساعة): بعدَ المصادقة، مفتاحُه معرّفُ المستخدمِ من جلسةٍ موقَّعةٍ
 *   منّا — يمنعُ التعدادَ المستمرَّ للرموز.
 *
 * ## `No Block Oracle` في النقل
 *
 * الحالاتُ السبعُ تُعادُ بـ`200` وجسمٍ واحدٍ (`{"found":false}`) وبالرؤوسِ نفسِها: لا رأسَ
 * ولا رمزَ حالةٍ يُفرِّقُ بينها. وخطأُ الشكلِ (`400`) يسبقُ أيَّ قراءةٍ فلا يكشفُ شيئًا.
 */

import { type Context, Hono } from "hono";
import {
  parseResolveBody,
  type ResolveNetworkDeps,
  resolveNetworkContact,
} from "../../../../packages/application/identity/resolve-network-contact.ts";
import type { ResolveViewerDeps } from "../../../../packages/application/identity/resolve-viewer.ts";
import { identifyNetworkViewer } from "../../../../packages/application/identity/wasla-card.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";
import { bearerTokenFrom } from "./me.ts";
import { readBounded } from "./telegram-webhook.ts";

export interface NetworkResolveRouteDependencies {
  readonly resolve?: ResolveNetworkDeps & { readonly viewer: ResolveViewerDeps };
  readonly limits?: {
    readonly perAddress: RateLimiter;
    readonly perUser: RateLimiter;
  };
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

/** جسمُ الطلبِ مفتاحٌ واحدٌ قصير — حدُّ نقلٍ لا قيمةٌ تجاريّة. */
export const NETWORK_RESOLVE_MAX_BYTES = 512;

const STATUS: Readonly<Record<string, 401 | 403 | 404 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_INVALID: 401,
  SESSION_EXPIRED: 401,
  SESSION_NOT_AVAILABLE: 503,
  ACCOUNT_BLOCKED: 403,
  PROFILE_NOT_AVAILABLE: 503,
  ACCOUNT_NOT_FOUND: 404,
  NETWORK_DIRECTORY_NOT_AVAILABLE: 503,
};

function rejected(c: Context, error: string) {
  return c.json({ ok: false, error }, STATUS[error] ?? 503);
}

export function createNetworkResolveRoutes(deps: NetworkResolveRouteDependencies): Hono {
  const app = new Hono();

  app.post("/v1/network/resolve", async (c) => {
    const addressDecision = await deps.limits?.perAddress.hit(
      `network-resolve:${clientAddress(c.req.header("x-forwarded-for"))}`,
    );
    const addressExceeded = rateLimitRejection(c, addressDecision);
    if (addressExceeded !== null) return addressExceeded;

    const resolve = deps.resolve;
    if (resolve === undefined) {
      deps.log?.("network_resolve.route_disabled", {});
      return rejected(c, "SESSION_NOT_AVAILABLE");
    }

    const viewer = await identifyNetworkViewer(
      resolve.viewer,
      bearerTokenFrom(c.req.header("authorization")),
    );
    if (!viewer.ok) return rejected(c, viewer.error);

    const userDecision = await deps.limits?.perUser.hit(`network-resolve:${viewer.value.userId}`);
    const userExceeded = rateLimitRejection(c, userDecision);
    if (userExceeded !== null) return userExceeded;

    const declaredLength = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declaredLength) && declaredLength > NETWORK_RESOLVE_MAX_BYTES) {
      return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const raw = await readBounded(c.req.raw.body, NETWORK_RESOLVE_MAX_BYTES);
    if (raw === null) return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ ok: false, error: "INVALID_JSON" }, 400);
    }
    const input = parseResolveBody(body);
    if (input === null) return c.json({ ok: false, error: "INVALID_BODY" }, 400);

    const result = await resolveNetworkContact(
      resolve,
      input,
      viewer.value.languageCode,
      viewer.value.userId,
    );
    if (!result.ok) {
      if (result.error === "WASLA_QR_UNAVAILABLE") return c.json({ code: result.error }, 503);
      return rejected(c, result.error);
    }
    return c.json(result.value);
  });

  return app;
}
