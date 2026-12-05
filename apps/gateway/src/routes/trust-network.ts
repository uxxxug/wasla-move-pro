/**
 * الغرض: مساراتُ شبكةِ الثقة (`WR-64` · ADR 0326، المرحلة 1A، PR 3):
 *   - `GET  /v1/network/overview`          — جهاتي ودوائري ودعواتي الواردةُ وتزكياتي والحصص.
 *   - `POST /v1/network/people`            — بطاقةُ الثقةِ بطبقاتِها الثلاث (`{wasla_code}` أو `{qr_token}`).
 *   - `GET  /v1/network/circles/:circleId` — تفاصيلُ دائرةٍ لمالكِها أو لعضوٍ نشطٍ فيها.
 *   - `POST /v1/network/commands`          — كلُّ كتابةٍ: أمرٌ واحدٌ من قائمةٍ مغلقة.
 *   - `GET  /v1/network/mobility`          — `WR-66` (ADR 0328): توابعي وجداولي وما أُشاهدُه اليوم.
 *   - `POST /v1/network/mobility/commands` — `WR-66`: أوامرُ الجداولِ والأيّامِ ونيّةُ Wasla Move.
 * الحالة: منفّذ فعلياً — `WR-64`.
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts`.
 *
 * ## الترتيب (كما في `WR-63`)
 *
 * حدُّ العنوانِ قبلَ المصادقةِ على البطاقةِ وحدَها (بابُ تعداد) ← المصادقةُ (`401`/`403`/`404`)
 * ← حدُّ المستخدم ← الجسم ← القاعدة. وكلُّ ما لا يظهرُ للسائلِ `200 { found: false }` حرفًا كما
 * في `POST /v1/network/resolve` (`No Block Oracle`).
 */

import { type Context, Hono } from "hono";
import type { ResolveViewerDeps } from "../../../../packages/application/identity/resolve-viewer.ts";
import { identifyNetworkViewer } from "../../../../packages/application/identity/wasla-card.ts";
import {
  type CircleFirstStore,
  readCircleFirstAvailability,
} from "../../../../packages/application/network/circle-first.ts";
import {
  type MobilityStore,
  parseMobilityCommand,
  readMobilityOverview,
  runMobilityCommand,
} from "../../../../packages/application/network/mobility-routine.ts";
import {
  NETWORK_NOT_FOUND,
  parseNetworkCommand,
  personInputFrom,
  readNetworkCircle,
  readNetworkOverview,
  readNetworkPerson,
  runNetworkCommand,
  type TrustNetworkDeps,
  type TrustNetworkPublicErrorCode,
} from "../../../../packages/application/network/trust-network.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";
import { bearerTokenFrom } from "./me.ts";
import { readBounded } from "./telegram-webhook.ts";

export interface TrustNetworkRouteDependencies {
  readonly network?: TrustNetworkDeps & { readonly viewer: ResolveViewerDeps };
  readonly limits?: {
    readonly overviewPerUser: RateLimiter;
    readonly peoplePerAddress: RateLimiter;
    readonly peoplePerUser: RateLimiter;
    readonly circlePerUser: RateLimiter;
    readonly commandsPerUser: RateLimiter;
    /** WR-65 — العدُّ الحيُّ لسائقي الدائرة (الشاشة 06). */
    readonly circleFirstPerUser?: RateLimiter;
    /** WR-66 — نظرةُ التنقّلِ وأوامرُه (ADR 0328). */
    readonly mobilityPerUser?: RateLimiter;
    readonly mobilityCommandsPerUser?: RateLimiter;
  };
  /** WR-65 (ADR 0327) — غيابُه يُخفي الخيارَ بجوابٍ صادقٍ لا برقمٍ مُختلَق. */
  readonly circleFirst?: CircleFirstStore;
  /** WR-66 (ADR 0328) — غيابُه يُغلِقُ المسارينِ بـ`503` لا بقائمةٍ فارغة. */
  readonly mobility?: MobilityStore;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
  /**
   * `WR-72` (ADR 0334) — بعدَ حظرٍ ناجح: القاعدةُ أنهَت المكالمةَ في معاملتِه، والبوّابةُ تُبلِّغُ العميلينِ
   * (`call:state ended`). بلا انتظارٍ ولا أثرٍ في الردّ: عطبُه لا يُفسِدُ الحظر.
   */
  readonly onBlocked?: (userId: string) => void;
}

/** أكبرُ جسمٍ مقبول — أطولُ أمرٍ دعوةٌ بملاحظةِ 140 محرفًا. */
export const TRUST_NETWORK_MAX_BYTES = 1024;
/** WR-66 — أطولُ أمرٍ إنشاءُ جدولٍ بستّةِ ركّابٍ وثلاثةِ أوصافٍ عربيّة (60 + 80 + 80 محرفًا). */
export const MOBILITY_MAX_BYTES = 4096;

const STATUS: Readonly<Record<string, 400 | 401 | 403 | 404 | 409 | 422 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_INVALID: 401,
  SESSION_EXPIRED: 401,
  SESSION_NOT_AVAILABLE: 503,
  ACCOUNT_BLOCKED: 403,
  PROFILE_NOT_AVAILABLE: 503,
  ACCOUNT_NOT_FOUND: 404,
  NETWORK_STORE_NOT_AVAILABLE: 503,
  WASLA_QR_UNAVAILABLE: 503,
  ACTOR_UNAVAILABLE: 403,
  INVALID: 400,
  SELF: 422,
  CIRCLE_NOT_FOUND: 404,
  CIRCLE_LIMIT: 409,
  MEMBER_LIMIT: 409,
  DAILY_INVITE_LIMIT: 409,
  NOT_ELIGIBLE: 409,
  ALREADY_MEMBER: 409,
  ALREADY_INVITED: 409,
  NOT_A_MEMBER: 409,
  ENDORSEMENT_NOT_FOUND: 409,
  // WR-66 (ADR 0328)
  ROUTINE_NOT_FOUND: 404,
  DAY_NOT_FOUND: 404,
  DEPENDENT_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  DEPENDENT_LIMIT: 409,
  ROUTINE_LIMIT: 409,
  VIEWER_LIMIT: 409,
  DRIVER_NOT_ELIGIBLE: 409,
  PASSENGER_NOT_ELIGIBLE: 409,
  DRIVER_OVERLAP: 409,
  INVALID_TRANSITION: 409,
  // WR-69 (ADR 0331)
  NO_MOVE_ORDER: 409,
  ORDER_ALREADY_LINKED: 409,
};

function rejected(c: Context, error: TrustNetworkPublicErrorCode | string) {
  if (error === "WASLA_QR_UNAVAILABLE") return c.json({ code: error }, 503);
  return c.json({ ok: false, error }, STATUS[error] ?? 503);
}

async function jsonBody(
  c: Context,
  maxBytes: number = TRUST_NETWORK_MAX_BYTES,
): Promise<{ ok: true; body: unknown } | { ok: false; res: Response }> {
  const declared = Number(c.req.header("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, res: c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413) };
  }
  const raw = await readBounded(c.req.raw.body, maxBytes);
  if (raw === null)
    return { ok: false, res: c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413) };
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, res: c.json({ ok: false, error: "INVALID_JSON" }, 400) };
  }
}

export function createTrustNetworkRoutes(deps: TrustNetworkRouteDependencies): Hono {
  const app = new Hono();

  /** المصادقةُ ثمَّ حدُّ المستخدم — يعيدُ السائلَ أو جوابَ الرفضِ الجاهز. */
  const authorize = async (
    c: Context,
    limiter:
      | "overviewPerUser"
      | "peoplePerUser"
      | "circlePerUser"
      | "commandsPerUser"
      | "circleFirstPerUser"
      | "mobilityPerUser"
      | "mobilityCommandsPerUser",
  ) => {
    const network = deps.network;
    if (network === undefined) {
      deps.log?.("trust_network.route_disabled", {});
      return { ok: false as const, res: rejected(c, "SESSION_NOT_AVAILABLE") };
    }
    const viewer = await identifyNetworkViewer(
      network.viewer,
      bearerTokenFrom(c.req.header("authorization")),
    );
    if (!viewer.ok) return { ok: false as const, res: rejected(c, viewer.error) };
    const decision = await deps.limits?.[limiter]?.hit(
      `trust-network-${limiter}:${viewer.value.userId}`,
    );
    const exceeded = rateLimitRejection(c, decision);
    if (exceeded !== null) return { ok: false as const, res: exceeded };
    return { ok: true as const, network, viewer: viewer.value };
  };

  app.get("/v1/network/overview", async (c) => {
    const auth = await authorize(c, "overviewPerUser");
    if (!auth.ok) return auth.res;
    const result = await readNetworkOverview(auth.network, auth.viewer.userId);
    return result.ok ? c.json(result.value) : rejected(c, result.error);
  });

  app.post("/v1/network/people", async (c) => {
    const addressDecision = await deps.limits?.peoplePerAddress.hit(
      `trust-network-people:${clientAddress(c.req.header("x-forwarded-for"))}`,
    );
    const addressExceeded = rateLimitRejection(c, addressDecision);
    if (addressExceeded !== null) return addressExceeded;

    const auth = await authorize(c, "peoplePerUser");
    if (!auth.ok) return auth.res;
    const parsed = await jsonBody(c);
    if (!parsed.ok) return parsed.res;
    const input = personInputFrom(parsed.body);
    if (input === null) return c.json({ ok: false, error: "INVALID_BODY" }, 400);
    const result = await readNetworkPerson(auth.network, auth.viewer, input);
    return result.ok ? c.json(result.value) : rejected(c, result.error);
  });

  app.get("/v1/network/circles/:circleId", async (c) => {
    const auth = await authorize(c, "circlePerUser");
    if (!auth.ok) return auth.res;
    const result = await readNetworkCircle(
      auth.network,
      auth.viewer.userId,
      c.req.param("circleId"),
    );
    return result.ok ? c.json({ circle: result.value }) : rejected(c, result.error);
  });

  /**
   * WR-65 — «اطلب من دائرتي أولًا»: كم سائقًا من دوائرِك متاحٌ الآنَ لهذه الخدمة. لا يُقرأُ
   * إلّا حينَ تفتحُ الشاشةُ 06 الخيار، ولا يمسُّ مسارَ الطلبِ العاديّ.
   */
  app.get("/v1/network/circle-first", async (c) => {
    const auth = await authorize(c, "circleFirstPerUser");
    if (!auth.ok) return auth.res;
    if (deps.circleFirst === undefined) return rejected(c, "NETWORK_STORE_NOT_AVAILABLE");
    const result = await readCircleFirstAvailability(
      deps.circleFirst,
      auth.viewer.userId,
      c.req.query("service"),
    );
    if (!result.ok) {
      return result.error === "INVALID_SERVICE"
        ? c.json({ ok: false, error: "INVALID_SERVICE" }, 400)
        : rejected(c, result.error);
    }
    return c.json({ ok: true, ...result.value });
  });

  /** WR-66 — نظرةُ التنقّل: تُنشئُ يومَ الرياضِ الجاري كسولًا وتُعيدُ ما يخصُّ السائلَ وحدَه. */
  app.get("/v1/network/mobility", async (c) => {
    const auth = await authorize(c, "mobilityPerUser");
    if (!auth.ok) return auth.res;
    if (deps.mobility === undefined) return rejected(c, "NETWORK_STORE_NOT_AVAILABLE");
    const result = await readMobilityOverview(deps.mobility, auth.viewer.userId);
    return result.ok ? c.json({ ok: true, ...result.value }) : rejected(c, result.error);
  });

  app.post("/v1/network/mobility/commands", async (c) => {
    const auth = await authorize(c, "mobilityCommandsPerUser");
    if (!auth.ok) return auth.res;
    if (deps.mobility === undefined) return rejected(c, "NETWORK_STORE_NOT_AVAILABLE");
    const parsed = await jsonBody(c, MOBILITY_MAX_BYTES);
    if (!parsed.ok) return parsed.res;
    const command = parseMobilityCommand(parsed.body);
    if (command === null) return c.json({ ok: false, error: "INVALID_BODY" }, 400);
    const result = await runMobilityCommand(deps.mobility, auth.viewer.userId, command);
    if (!result.ok) {
      deps.log?.("mobility.command_rejected", { command: command.command, reason: result.error });
      return rejected(c, result.error);
    }
    return c.json(result.value);
  });

  app.post("/v1/network/commands", async (c) => {
    const auth = await authorize(c, "commandsPerUser");
    if (!auth.ok) return auth.res;
    const parsed = await jsonBody(c);
    if (!parsed.ok) return parsed.res;
    const command = parseNetworkCommand(parsed.body);
    if (command === null) return c.json({ ok: false, error: "INVALID_BODY" }, 400);
    if (command === "NOT_FOUND") return c.json(NETWORK_NOT_FOUND);
    const result = await runNetworkCommand(auth.network, auth.viewer.userId, command);
    if (!result.ok) {
      deps.log?.("trust_network.command_rejected", {
        command: command.command,
        reason: result.error,
      });
      return rejected(c, result.error);
    }
    if (command.command === "relationship.set" && command.state === "blocked") {
      try {
        deps.onBlocked?.(auth.viewer.userId);
      } catch {
        deps.log?.("trust_network.on_blocked_failed", {});
      }
    }
    return c.json(result.value);
  });

  return app;
}
