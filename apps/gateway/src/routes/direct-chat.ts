/**
 * `WR-55` (ADR 0317) — مساراتُ السائقينَ المفضّلينَ والمحادثةِ المباشرة.
 *
 * - `POST /v1/direct/open` — فتحُ المحادثةِ أو تغييرُ المفضّلة (من طلبٍ أو من سائق).
 * - `GET  /v1/direct/threads` — «سائقوني المفضّلون» للراكب.
 * - `GET  /v1/direct/clients` — «عملائي» للسائق.
 * - `GET  /v1/direct/ride-drivers?orders=…` — سائقو رحلاتِ «رحلاتي».
 * - `POST /v1/direct/:orderId/settings` — إعدادُ العلاقة (لكلِّ طرفٍ إعداداتُه).
 * - الرسائلُ والمكالمةُ على `/v1/direct/:orderId/…` بمعالجاتِ محادثةِ الطلبِ نفسِها
 *   (`orderChatHandlers`) ومخزنٍ آخر. المعرِّفُ معرِّفُ العلاقةِ واسمُه في المسارِ كأخيه.
 * `WR-73` (ADR 0335): وسائطُ المحادثةِ المباشرة — صورةٌ وصوتٌ ومقطعٌ ≤30 ث، لا مستندات:
 * - `POST /v1/direct/:orderId/chat/media?kind=&client_message_id=&duration_ms=` — جسمٌ ثنائيٌّ يُفحَصُ
 *   ويُنظَّفُ في الخادم ثمّ يُخزَّنُ في الدلوِ المنفصل `direct-chat-media`.
 * - `GET /v1/direct/:orderId/chat/attachments/:attachmentId` — رابطٌ قصيرٌ (120 ث) صادرٌ للطرفِ الطالب.
 * - `GET /v1/direct/media/:token` — فتحُ الرابط **بجلسةِ الطرفِ نفسِه** (`Authorization: Bearer`؛
 *   بلا جلسةٍ ⇒ `401`، فالرابطُ وحدَه لا يفتحُ شيئًا): يُعادُ التفويضُ (الطرفُ والحظرُ والانتهاءُ وحذفُ
 *   الرسالة) ثمّ تُقرأُ البايتاتُ عبرَ البوّابة بـ`no-store`. كلُّ رفضٍ بعدَ الجلسةِ `404 ATTACHMENT_NOT_FOUND`.
 *   الواجهةُ تجلبُ البايتاتِ بالترويسةِ ثمّ تعرضُها من نسخةٍ محلّيّة (`blob:`) — لا كوكيز (`F1-04`).
 *
 * - `GET  /v1/direct/:orderId/cards` و`POST /v1/direct/:orderId/cards/actions` — `WR-75` (ADR 0337): البطاقاتُ
 *   التنفيذيّةُ خلفَ `DIRECT_CHAT_CARDS=enabled`؛ وغيرُ ذلك `404` كمسارٍ لا وجودَ له. الحكمُ كلُّه في القاعدة.
 *
 * `WR-72` (ADR 0334): كلُّ `/v1/direct/*` يمرُّ أوّلًا بفحصِ الحسابِ المحجوبِ على المنصّة (`authorizeViewer`) —
 * `403 ACCOUNT_BLOCKED` بجلسةٍ صالحة، و`503 PROFILE_NOT_AVAILABLE` إن تعذّرت قراءةُ الحساب (`fail-closed`).
 * وبلا رمزٍ أو برمزٍ مرفوضٍ يُتركُ الجوابُ للمعالجِ كما كان (`401` قبلَ أيِّ نداءٍ للمخزن). ومحادثةُ الطلبِ لا تُمَسّ.
 */

import { type Context, Hono } from "hono";
import {
  type DirectCardsDeps,
  type DirectCardsErrorCode,
  readDirectCards,
  runDirectCardAction,
} from "../../../../packages/application/direct-cards/index.ts";
import {
  authorizeViewer,
  type ResolveViewerDeps,
} from "../../../../packages/application/identity/resolve-viewer.ts";
import {
  type DirectChatDeps,
  type DirectChatPublicErrorCode,
  listDriverDirectClients,
  listRiderDirectThreads,
  listRiderRideDrivers,
  openDirectThread,
  setDirectThreadSetting,
} from "../../../../packages/application/messaging/direct-chat.ts";
import {
  type DirectChatMediaOpenDeps,
  openDirectChatMediaLink,
} from "../../../../packages/application/messaging/direct-chat-media.ts";
import { parseCardActionRequest } from "../../../../packages/domain/direct-cards/index.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { rateLimitRejection } from "../rate-limit/guard.ts";
import {
  bearerTokenFrom,
  ORDER_CHAT_MAX_BYTES,
  type OrderChatRouteDependencies,
  orderChatHandlers,
} from "./order-chat.ts";
import { readBounded } from "./telegram-webhook.ts";

export interface DirectChatRouteDependencies extends OrderChatRouteDependencies {
  readonly direct?: DirectChatDeps;
  /** `WR-72` — قارئُ الحسابِ لفحصِ الحجبِ على المنصّةِ قبلَ أيِّ مسارٍ مباشر. */
  readonly directViewer?: ResolveViewerDeps;
  /** `WR-73` — فتحُ روابطِ وسائطِ المحادثةِ المباشرة. غيابُه ⇒ لا قراءةَ (`404` موحَّد). */
  readonly directMediaOpen?: DirectChatMediaOpenDeps;
  /** `WR-73` — حدُّ فتحِ الرابطِ بمفتاحِ الرمز (السجلُّ المغلق · `rate-limit/policy.ts`). */
  readonly directMediaLimiter?: RateLimiter;
  /** `WR-75` — البطاقاتُ التنفيذيّة؛ غائبةٌ ⇒ المساران `404` (`DIRECT_CHAT_CARDS` غيرُ `enabled`). */
  readonly cards?: DirectCardsDeps;
}

/** `WR-73` — رمزُ رابطِ القراءة: حمولةٌ base64url ثمَّ نقطةٌ ثمَّ HMAC-SHA256 (43 حرفًا). */
const MAX_TOKEN_LENGTH = 600;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,556}\.[A-Za-z0-9_-]{43}$/;

/** `WR-73` — ترويساتُ بايتاتِ الوسيط: لا تخزينَ ولا تخمينَ نوعٍ ولا تنفيذ. */
const MEDIA_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Content-Disposition": "inline",
  "Accept-Ranges": "bytes",
};

const CARDS_STATUS: Readonly<Record<DirectCardsErrorCode, 401 | 404 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  SESSION_INVALID: 401,
  SESSION_NOT_AVAILABLE: 503,
  CARD_NOT_FOUND: 404,
  CARDS_UNAVAILABLE: 503,
};

/** حدُّ جسمِ فعلِ البطاقة: سببٌ ≤ 140 حرفًا ومعرّفات — 4 كيلوبايت تكفي وتزيد. */
const CARD_ACTION_MAX_BYTES = 4_096;

const STATUS_BY_ERROR: Readonly<Record<DirectChatPublicErrorCode, 401 | 404 | 422 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  SESSION_INVALID: 401,
  SESSION_NOT_AVAILABLE: 503,
  MALFORMED: 422,
  NOT_FOUND: 404,
  CHAT_NOT_FOUND: 404,
  ACTION_INVALID: 422,
  SETTING_INVALID: 422,
  DIRECT_STORE_NOT_AVAILABLE: 503,
};

function rejected(c: Context, code: DirectChatPublicErrorCode) {
  return c.json({ ok: false, error: code }, STATUS_BY_ERROR[code]);
}

async function readJson(c: Context): Promise<unknown | "TOO_LARGE" | "INVALID"> {
  const declared = Number(c.req.header("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > ORDER_CHAT_MAX_BYTES) return "TOO_LARGE";
  const raw = await readBounded(c.req.raw.body, ORDER_CHAT_MAX_BYTES);
  if (raw === null) return "TOO_LARGE";
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return "INVALID";
  }
}

export function createDirectChatRoutes(deps: DirectChatRouteDependencies): Hono {
  const app = new Hono();
  const h = orderChatHandlers(deps);

  // `WR-72` — الحجبُ على المنصّةِ قبلَ كلِّ مسارٍ مباشر؛ الجلسةُ الغائبةُ أو المرفوضةُ للمعالجِ نفسِه.
  app.use("/v1/direct/*", async (c, next) => {
    const viewer = deps.directViewer;
    const accessToken = bearerTokenFrom(c.req.header("authorization"));
    if (viewer === undefined || accessToken === undefined) return next();
    const authorized = await authorizeViewer({ accessToken }, viewer);
    if (authorized.ok) return next();
    const code = authorized.error.publicCode;
    if (code === "ACCOUNT_BLOCKED" || code === "PROFILE_NOT_AVAILABLE") {
      c.header("Cache-Control", "no-store");
      return c.json({ ok: false, error: code }, code === "ACCOUNT_BLOCKED" ? 403 : 503);
    }
    return next();
  });

  app.post("/v1/direct/open", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.direct === undefined) return rejected(c, "DIRECT_STORE_NOT_AVAILABLE");
    const body = await readJson(c);
    if (body === "TOO_LARGE") return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    if (body === "INVALID") return rejected(c, "MALFORMED");
    const result = await openDirectThread(deps.direct, {
      accessToken: bearerTokenFrom(c.req.header("authorization")),
      body,
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({ ok: true, thread_id: result.value.threadId, state: result.value.state });
  });

  app.get("/v1/direct/threads", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.direct === undefined) return rejected(c, "DIRECT_STORE_NOT_AVAILABLE");
    const result = await listRiderDirectThreads(deps.direct, {
      accessToken: bearerTokenFrom(c.req.header("authorization")),
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({
      ok: true,
      items: result.value,
      calls: { enabled: deps.calls?.enabled === true },
    });
  });

  app.get("/v1/direct/clients", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.direct === undefined) return rejected(c, "DIRECT_STORE_NOT_AVAILABLE");
    const result = await listDriverDirectClients(deps.direct, {
      accessToken: bearerTokenFrom(c.req.header("authorization")),
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({
      ok: true,
      items: result.value,
      calls: { enabled: deps.calls?.enabled === true },
    });
  });

  app.get("/v1/direct/ride-drivers", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.direct === undefined) return rejected(c, "DIRECT_STORE_NOT_AVAILABLE");
    const result = await listRiderRideDrivers(deps.direct, {
      accessToken: bearerTokenFrom(c.req.header("authorization")),
      orders: c.req.query("orders"),
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({ ok: true, items: result.value });
  });

  app.post("/v1/direct/:orderId/settings", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.direct === undefined) return rejected(c, "DIRECT_STORE_NOT_AVAILABLE");
    const body = await readJson(c);
    if (body === "TOO_LARGE") return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    if (body === "INVALID") return rejected(c, "MALFORMED");
    const result = await setDirectThreadSetting(deps.direct, {
      accessToken: bearerTokenFrom(c.req.header("authorization")),
      threadId: c.req.param("orderId"),
      body,
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({ ok: true, state: result.value.state });
  });

  // `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّة. المعطَّلةُ كمسارٍ لا وجودَ له.
  app.get("/v1/direct/:orderId/cards", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.cards === undefined) return c.json({ ok: false, error: "NOT_FOUND" }, 404);
    const result = await readDirectCards(deps.cards, {
      accessToken: bearerTokenFrom(c.req.header("authorization")),
      threadId: c.req.param("orderId"),
    });
    if (!result.ok) return c.json({ ok: false, error: result.error }, CARDS_STATUS[result.error]);
    return c.json({ ok: true, role: result.value.role, cards: result.value.cards });
  });

  app.post("/v1/direct/:orderId/cards/actions", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.cards === undefined) return c.json({ ok: false, error: "NOT_FOUND" }, 404);
    const accessToken = bearerTokenFrom(c.req.header("authorization"));
    if (accessToken === undefined) return c.json({ ok: false, error: "SESSION_REQUIRED" }, 401);
    const declared = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > CARD_ACTION_MAX_BYTES) {
      return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const raw = await readBounded(c.req.raw.body, CARD_ACTION_MAX_BYTES);
    if (raw === null) return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      return c.json({ ok: false, error: "MALFORMED" }, 400);
    }
    const request = parseCardActionRequest(body);
    if (request === null) return c.json({ ok: false, error: "MALFORMED" }, 400);
    const result = await runDirectCardAction(deps.cards, {
      accessToken,
      threadId: c.req.param("orderId"),
      request,
    });
    if (!result.ok) return c.json({ ok: false, error: result.error }, CARDS_STATUS[result.error]);
    const outcome = result.value;
    if (outcome.kind === "state_changed") {
      return c.json({ ok: false, error: "STATE_CHANGED", state: outcome.state }, 409);
    }
    if (outcome.kind === "rejected") return c.json({ ok: false, error: outcome.reason }, 422);
    if (outcome.kind === "choose") {
      return c.json({ ok: true, outcome: "choose", candidates: outcome.candidates });
    }
    return c.json({ ok: true, outcome: outcome.kind, state: outcome.state });
  });

  app.get("/v1/direct/:orderId/chat", (c) =>
    h.readChat(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/direct/:orderId/chat/messages", (c) =>
    h.postMessage(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.delete("/v1/direct/:orderId/chat/messages/:messageId", (c) =>
    h.deleteMessage(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/direct/:orderId/chat/read", (c) =>
    h.markRead(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/direct/:orderId/chat/media", (c) => {
    c.header("Cache-Control", "no-store");
    return h.postMedia(c, bearerTokenFrom(c.req.header("authorization")));
  });
  app.get("/v1/direct/:orderId/chat/attachments/:attachmentId", (c) =>
    h.readAttachment(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.get("/v1/direct/media/:token", async (c) => {
    c.header("Cache-Control", "no-store");
    const open = deps.directMediaOpen;
    if (open === undefined) return c.json({ ok: false, error: "ATTACHMENT_NOT_FOUND" }, 404);
    const token = c.req.param("token");
    // الشكلُ قبلَ الحدِّ والتوقيع — والرفضُ واحدٌ للشكلِ والتزويرِ والمنع.
    if (token.length > MAX_TOKEN_LENGTH || !TOKEN_PATTERN.test(token)) {
      return c.json({ ok: false, error: "ATTACHMENT_NOT_FOUND" }, 404);
    }
    const exceeded = rateLimitRejection(
      c,
      await deps.directMediaLimiter?.hit(`direct-media:${token}`),
    );
    if (exceeded !== null) return exceeded;
    const result = await openDirectChatMediaLink(open, {
      token,
      range: c.req.header("range") ?? null,
      accessToken: bearerTokenFrom(c.req.header("authorization")),
    });
    if (!result.ok) {
      const code = result.error;
      if (code === "ATTACHMENT_NOT_FOUND") return c.json({ ok: false, error: code }, 404);
      if (code === "SESSION_REQUIRED" || code === "SESSION_INVALID" || code === "SESSION_EXPIRED") {
        return c.json({ ok: false, error: code }, 401);
      }
      return c.json({ ok: false, error: code }, 503);
    }
    const headers = new Headers(MEDIA_HEADERS);
    headers.set("Content-Type", result.value.mimeType);
    if (result.value.contentLength !== null)
      headers.set("Content-Length", result.value.contentLength);
    if (result.value.contentRange !== null) headers.set("Content-Range", result.value.contentRange);
    return new Response(result.value.body, { status: result.value.status, headers });
  });
  app.get("/v1/direct/:orderId/call", (c) =>
    h.readCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/direct/:orderId/call", (c) =>
    h.startCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/direct/:orderId/call/:callId/answer", (c) =>
    h.answerCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/direct/:orderId/call/:callId/end", (c) =>
    h.endCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );

  return app;
}
