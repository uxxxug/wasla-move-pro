/**
 * الغرض: مساراتُ سوقِ Move (`WR-89` الكتالوجُ والعروض · `WR-90` الحجزُ والتقييم):
 *   - `GET  /v1/move/catalog`               — مجالاتُ مدينتي وأنواعُها المفعَّلةُ بمواصفاتِ سماتها.
 *   - `GET  /v1/move/explore`               — العروضُ المنشورةُ في مدينتي (`domain`/`kind`/`after`/`limit`).
 *   - `GET  /v1/move/offerings/:offeringId` — تفصيلُ عرضٍ ونوافذُ توفّرِه وفتراتُه المشغولة.
 *   - `GET  /v1/move/me`                    — عروضي وحجوزي عميلًا والحجوزُ الواردةُ على عروضي.
 *   - `GET  /v1/move/bookings/:bookingId`   — حجزٌ أنا طرفٌ فيه، وعرضُه وتقييمُه.
 *   - `GET  /v1/move/resources`             — مواردي التشغيليّةُ والعروضُ المربوطةُ بها (WR-96).
 *   - `POST /v1/move/commands`              — كلُّ كتابةٍ: أمرٌ واحدٌ من قائمةٍ مغلقةٍ (أحدَ عشر).
 * الحالة: منفّذ فعلياً — `WR-89` الشريحة 2. العقد: `docs/wasla-pro/21-move-api.md`.
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts`.
 *
 * ## الترتيب
 *   المصادقةُ (`401`/`403`/`404`) ← حدُّ المستخدم (`429`) ← الجسمُ أو الاستعلام (`413`/`400`) ←
 *   القاعدة. ومخزنٌ غائبٌ (المفتاحُ `MOVE_MARKET_API` غيرُ `enabled`) ⇒ `503` بعدَ المصادقة.
 *   ليسَ طرفًا في حجزٍ أو عرضٍ غيرِ منشور ⇒ `404` كالمعدوم (لا كاشفَ للوجود).
 */

import { type Context, Hono } from "hono";
import {
  exploreMove,
  isMoveId,
  type MoveMarketStore,
  parseExploreQuery,
  parseMoveCommand,
  readMoveBooking,
  readMoveCatalog,
  readMoveOffering,
  readMoveOverview,
  readMoveResources,
  runMoveCommand,
} from "../../../../packages/application/catalog/move-market.ts";
import type { ResolveViewerDeps } from "../../../../packages/application/identity/resolve-viewer.ts";
import { identifyNetworkViewer } from "../../../../packages/application/identity/wasla-card.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { rateLimitRejection } from "../rate-limit/guard.ts";
import { bearerTokenFrom } from "./me.ts";
import { readBounded } from "./telegram-webhook.ts";

export type MoveMarketLimiter =
  | "catalogPerUser"
  | "explorePerUser"
  | "offeringPerUser"
  | "overviewPerUser"
  | "bookingPerUser"
  | "resourcesPerUser"
  | "commandsPerUser";

export interface MoveMarketRouteDependencies {
  readonly viewer?: ResolveViewerDeps;
  /** غيابُه يُغلِقُ المساراتِ بـ`503` لا بقائمةٍ فارغة. */
  readonly store?: MoveMarketStore;
  readonly limits?: Partial<Record<MoveMarketLimiter, RateLimiter>>;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

/** أكبرُ جسمٍ مقبول — أطولُ أمرٍ إنشاءُ عرضٍ بعشرين سمة. */
export const MOVE_MARKET_MAX_BYTES = 4096;

export const MOVE_STATUS: Readonly<Record<string, 400 | 401 | 403 | 404 | 409 | 422 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_INVALID: 401,
  SESSION_EXPIRED: 401,
  SESSION_NOT_AVAILABLE: 503,
  ACCOUNT_BLOCKED: 403,
  PROFILE_NOT_AVAILABLE: 503,
  ACCOUNT_NOT_FOUND: 404,
  MOVE_STORE_NOT_AVAILABLE: 503,
  MOVE_MARKET_NOT_AVAILABLE: 503,
  INVALID_BODY: 400,
  INVALID_QUERY: 400,
  INVALID_REQUEST: 400,
  INVALID_IDEMPOTENCY_KEY: 400,
  OFFERING_NOT_FOUND: 404,
  BOOKING_NOT_FOUND: 404,
  NOT_ALLOWED: 403,
  UNKNOWN_KIND: 422,
  KIND_INACTIVE: 422,
  INVALID_ATTRIBUTES: 422,
  INVALID_WINDOW: 422,
  INVALID_RATING: 422,
  SELF_BOOKING: 409,
  OFFERING_NOT_BOOKABLE: 409,
  OUTSIDE_AVAILABILITY: 409,
  BOOKING_OVERLAP: 409,
  IDEMPOTENCY_CONFLICT: 409,
  ILLEGAL_TRANSITION: 409,
  ILLEGAL_OFFERING_TRANSITION: 409,
  BOOKING_NOT_COMPLETED: 409,
  BOOKING_NOT_STARTED: 409,
  RATING_WINDOW_CLOSED: 409,
  RATING_RATER_MISMATCH: 409,
  RESOURCE_NOT_FOUND: 404,
  RESOURCE_TAKEN: 409,
  RESOURCE_RETIRED: 409,
  RESOURCE_IN_USE: 409,
  RESOURCE_CONFLICT: 409,
  /** WR-97: طلبٌ معلَّقٌ انقضت مهلتُه (بدايةُ وقتِه) فلا يُؤكَّدُ ولا يُعادُ جدولتُه. */
  HOLD_EXPIRED: 409,
};

function rejected(c: Context, error: string) {
  return c.json({ ok: false, error }, MOVE_STATUS[error] ?? 503);
}

async function jsonBody(
  c: Context,
): Promise<{ ok: true; body: unknown } | { ok: false; res: Response }> {
  const declared = Number(c.req.header("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > MOVE_MARKET_MAX_BYTES) {
    return { ok: false, res: c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413) };
  }
  const raw = await readBounded(c.req.raw.body, MOVE_MARKET_MAX_BYTES);
  if (raw === null)
    return { ok: false, res: c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413) };
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, res: c.json({ ok: false, error: "INVALID_JSON" }, 400) };
  }
}

export function createMoveMarketRoutes(deps: MoveMarketRouteDependencies): Hono {
  const app = new Hono();

  /** المصادقةُ ثمَّ حدُّ المستخدمِ ثمَّ وجودُ المخزن — يعيدُ السائلَ والمخزنَ أو جوابَ الرفض. */
  const authorize = async (c: Context, limiter: MoveMarketLimiter) => {
    if (deps.viewer === undefined) {
      deps.log?.("move_market.route_disabled", {});
      return { ok: false as const, res: rejected(c, "SESSION_NOT_AVAILABLE") };
    }
    const viewer = await identifyNetworkViewer(
      deps.viewer,
      bearerTokenFrom(c.req.header("authorization")),
    );
    if (!viewer.ok) return { ok: false as const, res: rejected(c, viewer.error) };
    const decision = await deps.limits?.[limiter]?.hit(
      `move-market-${limiter}:${viewer.value.userId}`,
    );
    const exceeded = rateLimitRejection(c, decision);
    if (exceeded !== null) return { ok: false as const, res: exceeded };
    if (deps.store === undefined) {
      return { ok: false as const, res: rejected(c, "MOVE_MARKET_NOT_AVAILABLE") };
    }
    return { ok: true as const, store: deps.store, viewer: viewer.value };
  };

  app.get("/v1/move/catalog", async (c) => {
    const auth = await authorize(c, "catalogPerUser");
    if (!auth.ok) return auth.res;
    const result = await readMoveCatalog(auth.store, auth.viewer.userId);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.get("/v1/move/explore", async (c) => {
    const auth = await authorize(c, "explorePerUser");
    if (!auth.ok) return auth.res;
    const query = parseExploreQuery({
      domain: c.req.query("domain"),
      kind: c.req.query("kind"),
      after: c.req.query("after"),
      limit: c.req.query("limit"),
    });
    if (query === null) return rejected(c, "INVALID_QUERY");
    const result = await exploreMove(auth.store, auth.viewer.userId, query);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.get("/v1/move/offerings/:offeringId", async (c) => {
    const auth = await authorize(c, "offeringPerUser");
    if (!auth.ok) return auth.res;
    const offeringId = c.req.param("offeringId");
    // معرّفٌ معيبُ الشكلِ لا يُرسَلُ إلى القاعدة، وجوابُه جوابُ المعدومِ نفسُه.
    if (!isMoveId(offeringId)) return rejected(c, "OFFERING_NOT_FOUND");
    const result = await readMoveOffering(auth.store, auth.viewer.userId, offeringId);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.get("/v1/move/me", async (c) => {
    const auth = await authorize(c, "overviewPerUser");
    if (!auth.ok) return auth.res;
    const result = await readMoveOverview(auth.store, auth.viewer.userId);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.get("/v1/move/bookings/:bookingId", async (c) => {
    const auth = await authorize(c, "bookingPerUser");
    if (!auth.ok) return auth.res;
    const bookingId = c.req.param("bookingId");
    if (!isMoveId(bookingId)) return rejected(c, "BOOKING_NOT_FOUND");
    const result = await readMoveBooking(auth.store, auth.viewer.userId, bookingId);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.get("/v1/move/resources", async (c) => {
    const auth = await authorize(c, "resourcesPerUser");
    if (!auth.ok) return auth.res;
    const result = await readMoveResources(auth.store, auth.viewer.userId);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.post("/v1/move/commands", async (c) => {
    const auth = await authorize(c, "commandsPerUser");
    if (!auth.ok) return auth.res;
    const parsed = await jsonBody(c);
    if (!parsed.ok) return parsed.res;
    const command = parseMoveCommand(parsed.body);
    if (command === null) return rejected(c, "INVALID_BODY");
    const result = await runMoveCommand(auth.store, auth.viewer.userId, command);
    if (!result.ok) {
      deps.log?.("move_market.command_rejected", { command: command.type, reason: result.error });
      return rejected(c, result.error);
    }
    return c.json({ ok: true, ...result.value });
  });

  return app;
}
