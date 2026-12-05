/**
 * الغرض: `WR-04` — مساراتُ محادثةِ طرفَي الطلبِ:
 *   `GET /v1/orders/:orderId/chat?after=<seq>` و`POST /v1/orders/:orderId/chat/messages`
 *   و`POST /v1/orders/:orderId/chat/read`.
 *   `WR-34` (ADR 0305): `POST /v1/orders/:orderId/chat/media?kind=&client_message_id=&duration_ms=`
 *   (جسمٌ ثنائيٌّ خام، يُفحَصُ ويُنظَّفُ في الخادم) و`GET /v1/orders/:orderId/chat/attachments/:id`
 *   (رابطٌ موقَّعٌ قصيرٌ لطرفِ المحادثةِ وحدَه، `Cache-Control: no-store`).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/gateway/src/routes
 * يُستخدم من: `apps/gateway/src/server.ts` عبرَ تركيبٍ اختياريٍّ.
 * الحاكم: `docs/adr/0263-order-chat-in-miniapp.md`.
 *
 * مسارٌ واحدٌ للراكبِ والسائقِ: الدورُ **يحكمُه الخادمُ** من الطلبِ والجلسة، لا
 * بادئةُ المسارِ ولا حقلٌ يرسلُه العميل. ولا يُسجَّلُ نصُّ رسالةٍ ولا معرّفُ تيليجرام.
 */

import { type Context, Hono } from "hono";
import {
  answerOrderCall,
  endOrderCall,
  type OrderCallDeps,
  type OrderCallPublicErrorCode,
  type OrderCallSession,
  type OrderCallView,
  readOrderCall,
  startOrderCall,
} from "../../../../packages/application/messaging/order-call.ts";
import {
  deleteOrderChatMessage,
  markOrderChatRead,
  type OrderChatDeps,
  type OrderChatMessage,
  type OrderChatPublicErrorCode,
  postOrderChatMessage,
  readOrderChat,
} from "../../../../packages/application/messaging/order-chat.ts";
import {
  postOrderChatMedia,
  readOrderChatAttachment,
} from "../../../../packages/application/messaging/order-chat-media.ts";
import { navigationUrlFor } from "./place-links.ts";
import { readBounded } from "./telegram-webhook.ts";

export interface OrderChatRouteDependencies {
  /** غيابُها يُعطِّلُ المساراتِ بـ503 ولا يجعلُها تُجيبُ بلا تحقّق. */
  readonly chat?: OrderChatDeps;
  /** `WR-52` (ADR 0314) — مكالماتُ الصوت. غيابُها ⇒ `CALLS_DISABLED`. */
  readonly calls?: OrderCallDeps;
}

const CALL_STATUS_BY_ERROR: Readonly<
  Record<OrderCallPublicErrorCode, 401 | 404 | 409 | 422 | 503>
> = {
  SESSION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  SESSION_INVALID: 401,
  SESSION_NOT_AVAILABLE: 503,
  MALFORMED: 422,
  ORDER_ID_INVALID: 422,
  CHAT_NOT_FOUND: 404,
  CHAT_CLOSED: 409,
  CHAT_STORE_NOT_AVAILABLE: 503,
  CALLS_DISABLED: 503,
  CALL_BUSY: 409,
  CALL_NOT_FOUND: 404,
  CALL_ENDED: 409,
  CALL_REASON_INVALID: 422,
  CALL_RELAY_UNAVAILABLE: 503,
};

export function wireCall(call: OrderCallView) {
  return {
    id: call.id,
    state: call.state,
    outcome: call.outcome,
    caller_role: call.callerRole,
    outgoing: call.outgoing,
    created_at: call.createdAt,
    answered_at: call.answeredAt,
    ended_at: call.endedAt,
    ring_seconds: call.ringSeconds,
  };
}

function wireCallSession(session: OrderCallSession) {
  return {
    ok: true,
    status: session.status,
    call: wireCall(session.call),
    // أوراقُ TURN قصيرةُ العمرِ لهذا الطرفِ وحدَه — لا تُخزَّنُ ولا تُسجَّل.
    ice_servers: session.iceServers.map((server) => ({
      urls: server.urls,
      ...(server.username === undefined ? {} : { username: server.username }),
      ...(server.credential === undefined ? {} : { credential: server.credential }),
    })),
  };
}

/** رسالةٌ بألفِ محرفٍ عربيٍّ ومعرّفٍ — والحدُّ حدُّ نقلٍ لا قيمةٌ تجاريّة. */
export const ORDER_CHAT_MAX_BYTES = 4096;

const STATUS_BY_ERROR: Readonly<
  Record<OrderChatPublicErrorCode, 401 | 404 | 409 | 413 | 415 | 422 | 429 | 503>
> = {
  SESSION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  SESSION_INVALID: 401,
  SESSION_NOT_AVAILABLE: 503,
  // جسمٌ لا يُقرأُ رفضُ تحقّقٍ كأخواتِه — كما في مساراتِ الدعم.
  MALFORMED: 422,
  ORDER_ID_INVALID: 422,
  CLIENT_ID_INVALID: 422,
  // لا فرقَ بينَ «لا طلبَ» و«ليسَ طلبَكَ».
  CHAT_NOT_FOUND: 404,
  // الطلبُ انتهى: السجلُّ يُقرأُ ولا يُكتَبُ فيه.
  CHAT_CLOSED: 409,
  MESSAGE_EMPTY: 422,
  MESSAGE_TOO_LONG: 422,
  MESSAGE_KIND_INVALID: 422,
  LOCATION_INVALID: 422,
  CHAT_STORE_NOT_AVAILABLE: 503,
  // `WR-34` — الوسائط.
  MEDIA_DISABLED: 503,
  MEDIA_TOO_LARGE: 413,
  MEDIA_TYPE_UNSUPPORTED: 415,
  MEDIA_INVALID: 422,
  MEDIA_DURATION_INVALID: 422,
  MEDIA_QUOTA: 429,
  ATTACHMENT_INVALID: 422,
  // لا فرقَ بينَ «لا ملفَّ» و«ليسَ ملفَّكَ» ولا «ملفُّ محادثةٍ أخرى».
  ATTACHMENT_NOT_FOUND: 404,
  MEDIA_STORE_UNAVAILABLE: 503,
  // `WR-53` — الحذف: رسالةُ غيرِك كأنّها غيرُ موجودة، وما فاتَته النافذةُ تعارضُ حالة.
  MESSAGE_ID_INVALID: 422,
  MESSAGE_NOT_FOUND: 404,
  MESSAGE_NOT_DELETABLE: 409,
};

function rejected(c: Context, code: OrderChatPublicErrorCode) {
  return c.json({ ok: false, error: code }, STATUS_BY_ERROR[code]);
}

export function bearerTokenFrom(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1];
}

export function wireMessage(message: OrderChatMessage) {
  return {
    id: message.id,
    seq: message.seq,
    sender_role: message.senderRole,
    mine: message.mine,
    client_message_id: message.clientMessageId,
    kind: message.kind ?? "text",
    body: message.body,
    location:
      message.location === undefined || message.location === null
        ? null
        : {
            lat: message.location.lat,
            lng: message.location.lng,
            accuracy_m: message.location.accuracyM,
            label: message.location.label,
            // الرابطُ يُبنى في الخادمِ وحدَه (`F1-10`/`TG-005`): المصغَّرُ يفتحُ ما أُعطِيَ ولا يُركِّبُ عنوانًا.
            maps_url: navigationUrlFor({
              latitude: message.location.lat,
              longitude: message.location.lng,
            }),
          },
    translation:
      message.translation === undefined || message.translation === null
        ? null
        : {
            text: message.translation.text,
            from: message.translation.from,
            to: message.translation.to,
          },
    attachment:
      message.attachment === undefined || message.attachment === null
        ? null
        : {
            id: message.attachment.id,
            kind: message.attachment.kind,
            mime_type: message.attachment.mimeType,
            byte_size: message.attachment.byteSize,
            width: message.attachment.width,
            height: message.attachment.height,
            duration_ms: message.attachment.durationMs,
            available: message.attachment.available,
          },
    // `WR-53` — اقتباسُ الردّ.
    reply_to:
      message.replyTo === undefined || message.replyTo === null
        ? null
        : {
            seq: message.replyTo.seq,
            mine: message.replyTo.mine,
            kind: message.replyTo.kind,
            body: message.replyTo.body,
          },
    created_at: message.createdAt,
  };
}

/** `WR-34` — قراءةٌ ثنائيّةٌ محدودةٌ بالقياسِ الفعليِّ للتدفّق، لا بالترويسةِ وحدَها. */
export async function readBoundedBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array | "TOO_LARGE"> {
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return "TOO_LARGE";
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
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

/**
 * `WR-55` (ADR 0317) — معالجاتُ المحادثةِ والمكالمةِ مفصولةً عن مساراتِها، فتُركَّبُ على
 * `/v1/orders/:orderId` (محادثةُ الطلب) وعلى `/v1/direct/:orderId` (المحادثةُ المباشرة)
 * بالحكمِ نفسِه. المعرِّفُ في المسارِ يبقى اسمُه `orderId`: هوَ معرِّفُ الغرفة.
 */
export function orderChatHandlers(deps: OrderChatRouteDependencies) {
  const readChat = async (c: Context, accessToken: string | undefined) => {
    if (deps.chat === undefined) return rejected(c, "CHAT_STORE_NOT_AVAILABLE");
    const result = await readOrderChat(deps.chat, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      afterSeq: c.req.query("after"),
      beforeSeq: c.req.query("before"),
      tail: c.req.query("tail"),
    });
    if (!result.ok) return rejected(c, result.error);
    const thread = result.value;
    return c.json({
      ok: true,
      order: {
        id: thread.orderId,
        service: thread.service,
        status: thread.status,
        writable: thread.writable,
        // `WR-05` — معنى المبلغِ في رأسِ المحادثة.
        offer_mode: thread.offerTerms?.mode ?? null,
        offer_sar: thread.offerTerms?.offerSar ?? null,
      },
      my_role: thread.myRole,
      counterpart: {
        role: thread.counterpart.role,
        first_name: thread.counterpart.firstName,
        // `WR-53` — «متّصلٌ الآن» في رأسِ المحادثة.
        active: thread.counterpart.active === true,
      },
      messages: thread.messages.map(wireMessage),
      last_seq: thread.lastSeq,
      my_last_read_seq: thread.myLastReadSeq,
      counterpart_last_read_seq: thread.counterpartLastReadSeq,
      unread: thread.unread,
      // `WR-04` (ADR 0277) — الإفصاحُ: رسائلُ المحادثةِ تُترجَمُ آليًّا عبرَ خدمةٍ خارجيّة.
      translation_active: thread.translationActive === true,
      // `WR-34` — صفحاتُ الأقدمِ وقدرةُ الوسائط (الحدودُ من الخادمِ لا من العميل).
      has_older: thread.hasOlder === true,
      media: {
        enabled: thread.media?.enabled === true,
        image_max_bytes: thread.media?.imageMaxBytes ?? 0,
        voice_max_bytes: thread.media?.voiceMaxBytes ?? 0,
        voice_max_ms: thread.media?.voiceMaxMs ?? 0,
        video_max_bytes: thread.media?.videoMaxBytes ?? 0,
        video_max_ms: thread.media?.videoMaxMs ?? 0,
      },
      // `WR-52` — زرُّ الاتّصالِ يظهرُ حينَ تكونُ الميزةُ مفتوحةً وحدَها.
      calls: { enabled: deps.calls?.enabled === true },
      // `WR-53` — المحذوفاتُ لدى الجميعِ ونافذةُ الحذف.
      deleted_seqs: thread.deletedSeqs ?? [],
      delete_window_seconds: thread.deleteWindowSeconds ?? 0,
      // `WR-55` — المحادثةُ المباشرة: الإذنُ وسببُه والإعدادات (غائبٌ في محادثةِ الطلب).
      ...(thread.direct === undefined ? {} : { direct: thread.direct }),
    });
  };

  const postMedia = async (c: Context, accessToken: string | undefined) => {
    if (deps.chat === undefined) return rejected(c, "CHAT_STORE_NOT_AVAILABLE");
    const declared = Number(c.req.header("content-length") ?? Number.NaN);
    const result = await postOrderChatMedia(deps.chat, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      kind: c.req.query("kind"),
      clientMessageId: c.req.query("client_message_id"),
      durationMs: c.req.query("duration_ms"),
      declaredBytes: Number.isFinite(declared) ? declared : null,
      readBody: (maxBytes) => readBoundedBytes(c.req.raw.body, maxBytes),
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json(
      { ok: true, status: result.value.status, message: wireMessage(result.value.message) },
      result.value.status === "added" ? 201 : 200,
    );
  };

  const readAttachment = async (c: Context, accessToken: string | undefined) => {
    c.header("Cache-Control", "no-store");
    if (deps.chat === undefined) return rejected(c, "CHAT_STORE_NOT_AVAILABLE");
    const result = await readOrderChatAttachment(deps.chat, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      attachmentId: c.req.param("attachmentId"),
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({
      ok: true,
      url: result.value.url,
      expires_at: result.value.expiresAt,
      mime_type: result.value.mimeType,
    });
  };

  const postMessage = async (c: Context, accessToken: string | undefined) => {
    if (deps.chat === undefined) return rejected(c, "CHAT_STORE_NOT_AVAILABLE");
    const body = await readJson(c);
    if (body === "TOO_LARGE") return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    if (body === "INVALID") return rejected(c, "MALFORMED");
    const result = await postOrderChatMessage(deps.chat, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      body,
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json(
      { ok: true, status: result.value.status, message: wireMessage(result.value.message) },
      result.value.status === "added" ? 201 : 200,
    );
  };

  // `WR-53` (ADR 0315) — حذفُ رسالتي لدى الجميع.
  const deleteMessage = async (c: Context, accessToken: string | undefined) => {
    if (deps.chat === undefined) return rejected(c, "CHAT_STORE_NOT_AVAILABLE");
    const result = await deleteOrderChatMessage(deps.chat, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      messageId: c.req.param("messageId"),
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({ ok: true, status: result.value.status, seq: result.value.seq });
  };

  const markRead = async (c: Context, accessToken: string | undefined) => {
    if (deps.chat === undefined) return rejected(c, "CHAT_STORE_NOT_AVAILABLE");
    const body = await readJson(c);
    if (body === "TOO_LARGE") return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    if (body === "INVALID") return rejected(c, "MALFORMED");
    const result = await markOrderChatRead(deps.chat, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      body,
    });
    if (!result.ok) return rejected(c, result.error);
    return c.json({ ok: true, status: "read" });
  };

  // `WR-52` (ADR 0314) — المكالمات.
  const callRejected = (c: Context, code: OrderCallPublicErrorCode) =>
    c.json({ ok: false, error: code }, CALL_STATUS_BY_ERROR[code]);

  const readCall = async (c: Context, accessToken: string | undefined) => {
    c.header("Cache-Control", "no-store");
    if (deps.calls === undefined) return callRejected(c, "CALLS_DISABLED");
    const result = await readOrderCall(deps.calls, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
    });
    if (!result.ok) return callRejected(c, result.error);
    return c.json({
      ok: true,
      enabled: result.value.enabled,
      call: result.value.call === null ? null : wireCall(result.value.call),
    });
  };

  const startCall = async (c: Context, accessToken: string | undefined) => {
    c.header("Cache-Control", "no-store");
    if (deps.calls === undefined) return callRejected(c, "CALLS_DISABLED");
    const result = await startOrderCall(deps.calls, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
    });
    if (!result.ok) return callRejected(c, result.error);
    return c.json(wireCallSession(result.value), result.value.status === "started" ? 201 : 200);
  };

  const answerCall = async (c: Context, accessToken: string | undefined) => {
    c.header("Cache-Control", "no-store");
    if (deps.calls === undefined) return callRejected(c, "CALLS_DISABLED");
    const result = await answerOrderCall(deps.calls, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      callId: c.req.param("callId"),
    });
    if (!result.ok) return callRejected(c, result.error);
    return c.json(wireCallSession(result.value));
  };

  const endCall = async (c: Context, accessToken: string | undefined) => {
    if (deps.calls === undefined) return callRejected(c, "CALLS_DISABLED");
    const body = await readJson(c);
    if (body === "TOO_LARGE") return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    if (body === "INVALID") return callRejected(c, "MALFORMED");
    const reason =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).reason
        : undefined;
    const result = await endOrderCall(deps.calls, {
      accessToken: accessToken,
      orderId: c.req.param("orderId"),
      callId: c.req.param("callId"),
      reason,
    });
    if (!result.ok) return callRejected(c, result.error);
    return c.json({ ok: true, status: "ended", call: wireCall(result.value.call) });
  };

  return {
    readChat,
    postMedia,
    readAttachment,
    postMessage,
    deleteMessage,
    markRead,
    readCall,
    startCall,
    answerCall,
    endCall,
  };
}

export function createOrderChatRoutes(deps: OrderChatRouteDependencies): Hono {
  const app = new Hono();
  const h = orderChatHandlers(deps);
  app.get("/v1/orders/:orderId/chat", (c) =>
    h.readChat(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/orders/:orderId/chat/media", (c) =>
    h.postMedia(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.get("/v1/orders/:orderId/chat/attachments/:attachmentId", (c) =>
    h.readAttachment(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/orders/:orderId/chat/messages", (c) =>
    h.postMessage(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.delete("/v1/orders/:orderId/chat/messages/:messageId", (c) =>
    h.deleteMessage(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/orders/:orderId/chat/read", (c) =>
    h.markRead(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.get("/v1/orders/:orderId/call", (c) =>
    h.readCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/orders/:orderId/call", (c) =>
    h.startCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/orders/:orderId/call/:callId/answer", (c) =>
    h.answerCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  app.post("/v1/orders/:orderId/call/:callId/end", (c) =>
    h.endCall(c, bearerTokenFrom(c.req.header("authorization"))),
  );
  return app;
}
