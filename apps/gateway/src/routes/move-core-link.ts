/**
 * الغرض: ربطُ حسابِ Move Pro بطبقةِ ربطِ الحساباتِ في CORE (`WR-87`):
 *   - `GET  /v1/move/identity/core-link`        — حالةُ الربطِ كما نعرفُها، وحالةُ المراجعةِ من CORE حيًّا.
 *   - `POST /v1/move/identity/core-link`        — ربطٌ بفعلٍ صريح: `{ "initData": "…" }` موقَّعٌ طازجٌ لصاحبِ الجلسة.
 *   - `POST /v1/move/identity/core-link/unlink` — فكٌّ صريحٌ بطلبِ صاحبِه: `{ "reason": "account_request" }`.
 * الحالة: منفّذ فعلياً — `WR-87`. العقد: `docs/wasla-pro/19-identity-link.md` §«WR-87».
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts`.
 *
 * ## الترتيب
 *   المصادقةُ (`401`/`403`/`404`) ← حدُّ المستخدم (`429`) ← وجودُ عميلِ CORE (`503`) ← الجسم (`413`/`400`)
 *   ← الحكم. والتعارضُ `409` يحملُ المرآةَ وحالةَ المراجعةِ المركزيّة؛ لا طابورَ مراجعةٍ في Move.
 */

import { type Context, Hono } from "hono";
import {
  type CoreAccountLinkDeps,
  linkCoreAccount,
  parseLinkBody,
  parseUnlinkBody,
  readCoreLink,
  unlinkCoreAccount,
} from "../../../../packages/application/identity/core-account-link.ts";
import {
  authorizeViewer,
  type ResolveViewerDeps,
} from "../../../../packages/application/identity/resolve-viewer.ts";
import { currentCorrelation } from "../../../../packages/infrastructure/observability/correlation.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { rateLimitRejection } from "../rate-limit/guard.ts";
import { bearerTokenFrom } from "./me.ts";
import { readBounded } from "./telegram-webhook.ts";

export type MoveCoreLinkLimiter = "readPerUser" | "linkPerUser" | "unlinkPerUser";

export interface MoveCoreLinkRouteDependencies {
  readonly viewer?: ResolveViewerDeps;
  /** غيابُه (لا `CORE_API_BASE_URL` ولا رمزَ خدمة) يُغلِقُ المساراتِ بـ`503` لا بادّعاءِ ربط. */
  readonly link?: CoreAccountLinkDeps;
  readonly limits?: Partial<Record<MoveCoreLinkLimiter, RateLimiter>>;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

/** `initData` تيليجرامَ لا يتجاوزُ بضعةَ كيلوبايتات؛ والجسمُ حقلٌ واحد. */
export const MOVE_CORE_LINK_MAX_BYTES = 8192;

export const CORE_LINK_STATUS: Readonly<Record<string, 400 | 401 | 403 | 404 | 409 | 502 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_INVALID: 401,
  SESSION_EXPIRED: 401,
  SESSION_NOT_AVAILABLE: 503,
  ACCOUNT_BLOCKED: 403,
  PROFILE_NOT_AVAILABLE: 503,
  ACCOUNT_NOT_FOUND: 404,
  CORE_LINK_NOT_CONFIGURED: 503,
  INVALID_BODY: 400,
  TELEGRAM_PROOF_REJECTED: 401,
  TELEGRAM_IDENTITY_MISMATCH: 403,
  CORE_LINK_CONFLICT: 409,
  CORE_LINK_NOT_FOUND: 404,
  CORE_LINK_REJECTED: 502,
  CORE_LINK_UNAVAILABLE: 503,
  CORE_LINK_STORE_FAILED: 503,
};

function rejected(c: Context, error: string) {
  return c.json({ ok: false, error }, CORE_LINK_STATUS[error] ?? 503);
}

/**
 * معرّفُ الارتباطِ إلى CORE هوَ معرّفُ الطلبِ الذي ضبطَه الخادمُ (ADR 0043) — لا رأسَ `X-Request-Id`
 * وارِدًا من العميل. وخارجَ الوسيطِ (اختبارٌ يُركِّبُ المسارَ وحدَه) معرّفٌ جديد.
 */
function correlationFrom(_c: Context): string {
  return currentCorrelation()?.requestId ?? `move-${crypto.randomUUID()}`;
}

export function createMoveCoreLinkRoutes(deps: MoveCoreLinkRouteDependencies): Hono {
  const app = new Hono();

  const authorize = async (c: Context, limiter: MoveCoreLinkLimiter) => {
    if (deps.viewer === undefined) {
      return { ok: false as const, res: rejected(c, "SESSION_NOT_AVAILABLE") };
    }
    const viewer = await authorizeViewer(
      { accessToken: bearerTokenFrom(c.req.header("authorization")) },
      deps.viewer,
    );
    if (!viewer.ok) return { ok: false as const, res: rejected(c, viewer.error.publicCode) };
    const identity = viewer.value.identity;
    if (viewer.value.status !== "active" || identity === undefined) {
      return { ok: false as const, res: rejected(c, "ACCOUNT_NOT_FOUND") };
    }
    const decision = await deps.limits?.[limiter]?.hit(
      `move-core-link-${limiter}:${identity.userId}`,
    );
    const exceeded = rateLimitRejection(c, decision);
    if (exceeded !== null) return { ok: false as const, res: exceeded };
    if (deps.link === undefined) {
      return { ok: false as const, res: rejected(c, "CORE_LINK_NOT_CONFIGURED") };
    }
    return {
      ok: true as const,
      link: deps.link,
      viewer: { userId: identity.userId, telegramUserId: viewer.value.telegramUserId },
    };
  };

  const body = async (
    c: Context,
  ): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> => {
    const declared = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > MOVE_CORE_LINK_MAX_BYTES) {
      return { ok: false, res: c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413) };
    }
    const raw = await readBounded(c.req.raw.body, MOVE_CORE_LINK_MAX_BYTES);
    if (raw === null) {
      return { ok: false, res: c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413) };
    }
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false, res: c.json({ ok: false, error: "INVALID_JSON" }, 400) };
    }
  };

  app.get("/v1/move/identity/core-link", async (c) => {
    const auth = await authorize(c, "readPerUser");
    if (!auth.ok) return auth.res;
    const result = await readCoreLink(auth.link, auth.viewer.userId, correlationFrom(c));
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.post("/v1/move/identity/core-link", async (c) => {
    const auth = await authorize(c, "linkPerUser");
    if (!auth.ok) return auth.res;
    const parsed = await body(c);
    if (!parsed.ok) return parsed.res;
    const input = parseLinkBody(parsed.value);
    if (input === null) return rejected(c, "INVALID_BODY");
    const result = await linkCoreAccount(
      auth.link,
      auth.viewer,
      input.initData,
      correlationFrom(c),
    );
    if (!result.ok) {
      deps.log?.("move_core_link.link_rejected", { reason: result.error });
      return rejected(c, result.error);
    }
    if (result.value.link?.state === "conflict") {
      // التعارضُ ليسَ نجاحًا: `409` بالمرآةِ وحالةِ المراجعةِ المركزيّة، والقرارُ لمراجِعِ CORE.
      return c.json({ ok: false, error: "CORE_LINK_CONFLICT", ...result.value }, 409);
    }
    return c.json({ ok: true, ...result.value });
  });

  app.post("/v1/move/identity/core-link/unlink", async (c) => {
    const auth = await authorize(c, "unlinkPerUser");
    if (!auth.ok) return auth.res;
    const parsed = await body(c);
    if (!parsed.ok) return parsed.res;
    if (parseUnlinkBody(parsed.value) === null) return rejected(c, "INVALID_BODY");
    const result = await unlinkCoreAccount(auth.link, auth.viewer.userId, correlationFrom(c));
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  return app;
}
