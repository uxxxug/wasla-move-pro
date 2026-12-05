/**
 * الغرض: `WR-52` (ADR 0314) — مكالمةُ الصوتِ بينَ طرفَي الطلبِ داخلَ التطبيق.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/application/messaging
 * يُستخدم من: `apps/gateway/src/routes/order-call.ts`.
 *
 * ## ما يحكمُه الخادم
 *   - مَن يتّصلُ ومَن يُجيبُ: حكمُ `order_chat_party` نفسُه (طرفا الطلبِ في نافذةِ الكتابة)،
 *     والدورُ من الطلبِ والجلسةِ لا من العميل.
 *   - حالةُ المكالمة (رنينٌ ⇒ نشطةٌ ⇒ منتهية) ومدّتُها وسطرُها في المحادثة — في القاعدة.
 *   - خوادمُ TURN بأوراقِ اعتمادٍ قصيرةِ العمر تُصدَرُ لكلِّ طرفٍ عندَ البدءِ أو الرد.
 *
 * ## ما لا يمرُّ بالخادم
 *   الصوتُ نفسُه: يمرُّ بينَ الهاتفين (WebRTC، مشفَّرٌ DTLS-SRTP) عبرَ مُرحِّلِ TURN وحدَه
 *   (`iceTransportPolicy: "relay"`) فلا يرى أحدُ الطرفَين عنوانَ IP الآخر. ولا تسجيلَ ولا تخزين.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import {
  type OrderChatDeps,
  type OrderChatPublicErrorCode,
  type OrderChatRole,
  orderChatInternals,
} from "./order-chat.ts";

export type OrderCallState = "ringing" | "active" | "ended";
export type OrderCallOutcome = "completed" | "missed" | "declined" | "failed";
export type OrderCallEndReason = "hangup" | "decline" | "cancel" | "timeout" | "failed";

export interface OrderCallView {
  readonly id: string;
  readonly state: OrderCallState;
  readonly outcome: OrderCallOutcome | null;
  readonly callerRole: OrderChatRole;
  /** القارئُ هو المتّصل. */
  readonly outgoing: boolean;
  readonly createdAt: string;
  readonly answeredAt: string | null;
  readonly endedAt: string | null;
  readonly ringSeconds: number;
}

export interface IceServer {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

export type OrderCallStoreRejection =
  | "CHAT_NOT_FOUND"
  | "CHAT_CLOSED"
  | "CALL_BUSY"
  | "CALL_NOT_FOUND"
  | "CALL_ENDED"
  | "CALL_REASON_INVALID";

export type OrderCallStoreError =
  | { readonly rejection: OrderCallStoreRejection; readonly call?: OrderCallView | null }
  | { readonly reason: "UNAVAILABLE" };

export interface OrderCallStore {
  start(input: {
    readonly telegramUserId: string;
    readonly orderId: string;
  }): Promise<
    Result<
      { readonly status: "started" | "incoming"; readonly call: OrderCallView },
      OrderCallStoreError
    >
  >;
  answer(input: {
    readonly telegramUserId: string;
    readonly orderId: string;
    readonly callId: string;
  }): Promise<Result<{ readonly call: OrderCallView }, OrderCallStoreError>>;
  end(input: {
    readonly telegramUserId: string;
    readonly orderId: string;
    readonly callId: string;
    readonly reason: OrderCallEndReason;
  }): Promise<Result<{ readonly call: OrderCallView }, OrderCallStoreError>>;
  get(input: {
    readonly telegramUserId: string;
    readonly orderId: string;
  }): Promise<
    Result<
      { readonly call: OrderCallView | null; readonly myRole: OrderChatRole },
      OrderCallStoreError
    >
  >;
}

/** مُصدِرُ خوادمِ ICE (TURN بأوراقٍ قصيرة). `null` ⇒ تعذّرَ الإصدارُ الآن. */
export type IceServerIssuer = () => Promise<readonly IceServer[] | null>;

/** إشارةُ «تغيّرت المكالمة» — بلا صوتٍ ولا نصّ: الطرفُ الآخرُ يقرأُ الحالةَ من الخادم. */
export interface OrderCallSignal {
  readonly orderId: string;
  readonly callId: string;
  readonly state: OrderCallState;
}

export interface OrderCallDeps {
  readonly sessions: OrderChatDeps["sessions"];
  readonly store: OrderCallStore;
  readonly issueIceServers: IceServerIssuer;
  /** المفتاحُ الصريحُ (`ORDER_CHAT_CALLS=enabled`) + TURN مضبوط. */
  readonly enabled: boolean;
  readonly now: () => Date;
  readonly onChanged?: (signal: OrderCallSignal) => void;
  /** سطرُ المكالمةِ في المحادثةِ رسالةٌ جديدة ⇒ إشارةُ المحادثة. */
  readonly onChatChanged?: (orderId: string) => void;
  readonly log?: (event: string, meta: Record<string, unknown>) => void;
}

export type OrderCallPublicErrorCode =
  | Extract<
      OrderChatPublicErrorCode,
      | "SESSION_REQUIRED"
      | "SESSION_EXPIRED"
      | "SESSION_INVALID"
      | "SESSION_NOT_AVAILABLE"
      | "ORDER_ID_INVALID"
      | "CHAT_NOT_FOUND"
      | "CHAT_CLOSED"
      | "CHAT_STORE_NOT_AVAILABLE"
      | "MALFORMED"
    >
  | "CALLS_DISABLED"
  | "CALL_BUSY"
  | "CALL_NOT_FOUND"
  | "CALL_ENDED"
  | "CALL_REASON_INVALID"
  | "CALL_RELAY_UNAVAILABLE";

const END_REASONS: ReadonlySet<string> = new Set([
  "hangup",
  "decline",
  "cancel",
  "timeout",
  "failed",
]);

function publicCode(error: OrderCallStoreError): OrderCallPublicErrorCode {
  return "rejection" in error ? error.rejection : "CHAT_STORE_NOT_AVAILABLE";
}

async function identifyFor(
  deps: OrderCallDeps,
  accessToken: string | undefined,
  orderIdRaw: unknown,
): Promise<
  Result<{ readonly telegramUserId: string; readonly orderId: string }, OrderCallPublicErrorCode>
> {
  const { identify, readUuid } = orderChatInternals;
  const identified = await identify(
    { sessions: deps.sessions, now: deps.now } as OrderChatDeps,
    accessToken,
  );
  if (!identified.ok) return err(identified.error as OrderCallPublicErrorCode);
  const orderId = readUuid(orderIdRaw);
  if (orderId === null) return err("ORDER_ID_INVALID");
  return ok({ telegramUserId: identified.value, orderId });
}

export interface OrderCallSession {
  readonly status: "started" | "incoming" | "active";
  readonly call: OrderCallView;
  readonly iceServers: readonly IceServer[];
}

/** `POST /v1/orders/:orderId/call` — بدءُ مكالمةٍ (أو التقاطُ رنينٍ واردٍ إن اتّصلا معاً). */
export async function startOrderCall(
  deps: OrderCallDeps,
  input: { readonly accessToken: string | undefined; readonly orderId: unknown },
): Promise<Result<OrderCallSession, OrderCallPublicErrorCode>> {
  if (!deps.enabled) return err("CALLS_DISABLED");
  const who = await identifyFor(deps, input.accessToken, input.orderId);
  if (!who.ok) return who;
  // أوراقُ TURN أوّلاً: لا رنينَ عندَ الطرفِ الآخرِ لمكالمةٍ لا تستطيعُ أن تتّصل.
  const iceServers = await deps.issueIceServers();
  if (iceServers === null || iceServers.length === 0) {
    deps.log?.("order_call.relay_unavailable", { order_id: who.value.orderId });
    return err("CALL_RELAY_UNAVAILABLE");
  }
  const started = await deps.store.start(who.value);
  if (!started.ok) {
    deps.log?.("order_call.start_rejected", {
      order_id: who.value.orderId,
      error: publicCode(started.error),
    });
    return err(publicCode(started.error));
  }
  const { call, status } = started.value;
  if (status === "started")
    deps.onChanged?.({ orderId: who.value.orderId, callId: call.id, state: call.state });
  deps.log?.("order_call.started", { order_id: who.value.orderId, call_id: call.id, status });
  return ok({ status, call, iceServers });
}

/** `POST /v1/orders/:orderId/call/:callId/answer`. */
export async function answerOrderCall(
  deps: OrderCallDeps,
  input: {
    readonly accessToken: string | undefined;
    readonly orderId: unknown;
    readonly callId: unknown;
  },
): Promise<Result<OrderCallSession, OrderCallPublicErrorCode>> {
  if (!deps.enabled) return err("CALLS_DISABLED");
  const who = await identifyFor(deps, input.accessToken, input.orderId);
  if (!who.ok) return who;
  const callId = orderChatInternals.readUuid(input.callId);
  if (callId === null) return err("CALL_NOT_FOUND");
  const iceServers = await deps.issueIceServers();
  if (iceServers === null || iceServers.length === 0) return err("CALL_RELAY_UNAVAILABLE");
  const answered = await deps.store.answer({ ...who.value, callId });
  if (!answered.ok) return err(publicCode(answered.error));
  deps.onChanged?.({ orderId: who.value.orderId, callId, state: answered.value.call.state });
  deps.log?.("order_call.answered", { order_id: who.value.orderId, call_id: callId });
  return ok({ status: "active", call: answered.value.call, iceServers });
}

/** `POST /v1/orders/:orderId/call/:callId/end` بجسمِ `{reason}`. */
export async function endOrderCall(
  deps: OrderCallDeps,
  input: {
    readonly accessToken: string | undefined;
    readonly orderId: unknown;
    readonly callId: unknown;
    readonly reason: unknown;
  },
): Promise<Result<{ readonly call: OrderCallView }, OrderCallPublicErrorCode>> {
  // الإنهاءُ مسموحٌ وإن أُطفئَت الميزة: مكالمةٌ قائمةٌ لا تعلقُ بلا إنهاء.
  const who = await identifyFor(deps, input.accessToken, input.orderId);
  if (!who.ok) return who;
  const callId = orderChatInternals.readUuid(input.callId);
  if (callId === null) return err("CALL_NOT_FOUND");
  if (typeof input.reason !== "string" || !END_REASONS.has(input.reason)) {
    return err("CALL_REASON_INVALID");
  }
  const ended = await deps.store.end({
    ...who.value,
    callId,
    reason: input.reason as OrderCallEndReason,
  });
  if (!ended.ok) return err(publicCode(ended.error));
  deps.onChanged?.({ orderId: who.value.orderId, callId, state: "ended" });
  deps.onChatChanged?.(who.value.orderId);
  deps.log?.("order_call.ended", {
    order_id: who.value.orderId,
    call_id: callId,
    reason: input.reason,
    outcome: ended.value.call.outcome,
  });
  return ok(ended.value);
}

/** `GET /v1/orders/:orderId/call` — المكالمةُ الحيّةُ أو `null`، وهل الميزةُ مفتوحة. */
export async function readOrderCall(
  deps: OrderCallDeps,
  input: { readonly accessToken: string | undefined; readonly orderId: unknown },
): Promise<
  Result<
    { readonly enabled: boolean; readonly call: OrderCallView | null },
    OrderCallPublicErrorCode
  >
> {
  const who = await identifyFor(deps, input.accessToken, input.orderId);
  if (!who.ok) return who;
  const read = await deps.store.get(who.value);
  if (!read.ok) return err(publicCode(read.error));
  return ok({ enabled: deps.enabled, call: read.value.call });
}
