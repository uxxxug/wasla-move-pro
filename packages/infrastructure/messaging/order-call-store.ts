/**
 * الغرض: `WR-52` (ADR 0314) — محوِّلُ مكالماتِ الطلبِ على PostgreSQL: ينادي
 *   `start_order_call` و`answer_order_call` و`end_order_call` و`get_order_call`،
 *   ويقرأُ ردودَها بحذرٍ — حقلٌ ناقصٌ أو غريبٌ ⇒ `UNAVAILABLE` لا قيمةٌ مُخمَّنة.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/messaging
 * يُستخدم من: `apps/gateway/src/index.ts`.
 */

import type {
  OrderCallOutcome,
  OrderCallState,
  OrderCallStore,
  OrderCallStoreError,
  OrderCallStoreRejection,
  OrderCallView,
} from "../../application/messaging/order-call.ts";
import type { OrderChatRole } from "../../application/messaging/order-chat.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

const TELEGRAM_ID_PATTERN = /^[0-9]{1,19}$/;
const REJECTIONS: readonly OrderCallStoreRejection[] = [
  "CHAT_NOT_FOUND",
  "CHAT_CLOSED",
  "CALL_BUSY",
  "CALL_NOT_FOUND",
  "CALL_ENDED",
  "CALL_REASON_INVALID",
];
const STATES: readonly OrderCallState[] = ["ringing", "active", "ended"];
const OUTCOMES: readonly OrderCallOutcome[] = ["completed", "missed", "declined", "failed"];

type Payload = Readonly<Record<string, unknown>>;
const unavailable: OrderCallStoreError = { reason: "UNAVAILABLE" };

function isRecord(value: unknown): value is Payload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRole(value: unknown): OrderChatRole | null {
  return value === "rider" || value === "driver" ? value : null;
}

function readInstant(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** يُصدَّرُ للاختبار — قراءةُ `order_call_json`. */
export function readCallView(value: unknown): OrderCallView | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  const state = (STATES as readonly unknown[]).includes(value.state)
    ? (value.state as OrderCallState)
    : null;
  const outcome =
    value.outcome === null || value.outcome === undefined
      ? null
      : (OUTCOMES as readonly unknown[]).includes(value.outcome)
        ? (value.outcome as OrderCallOutcome)
        : undefined;
  const callerRole = readRole(value.caller_role);
  const createdAt = readInstant(value.created_at);
  const ring =
    typeof value.ring_seconds === "number" ? value.ring_seconds : Number(value.ring_seconds);
  if (
    id === null ||
    state === null ||
    outcome === undefined ||
    callerRole === null ||
    createdAt === null ||
    typeof value.outgoing !== "boolean" ||
    !Number.isFinite(ring)
  ) {
    return null;
  }
  return {
    id,
    state,
    outcome,
    callerRole,
    outgoing: value.outgoing,
    createdAt,
    answeredAt: readInstant(value.answered_at),
    endedAt: readInstant(value.ended_at),
    ringSeconds: ring,
  };
}

function rejectionFrom(payload: Payload): OrderCallStoreError {
  const code = payload.error;
  if (typeof code === "string" && (REJECTIONS as readonly string[]).includes(code)) {
    return { rejection: code as OrderCallStoreRejection, call: readCallView(payload.call) };
  }
  return unavailable;
}

async function call(
  sql: Sql,
  query: string,
  params: readonly unknown[],
): Promise<Result<Payload, OrderCallStoreError>> {
  try {
    const rows = await sql.unsafe<{ result: unknown }[]>(query, params as never[]);
    const result = rows[0]?.result;
    if (!isRecord(result)) return err(unavailable);
    return ok(result);
  } catch {
    return err(unavailable);
  }
}

/** `WR-55` (ADR 0317) — دوالُّ المكالمة: الطلبُ أو المحادثةُ المباشرة، بالشكلِ نفسِه. */
export interface CallStoreFunctions {
  readonly start: string;
  readonly answer: string;
  readonly end: string;
  readonly get: string;
}

export const ORDER_CALL_FUNCTIONS: CallStoreFunctions = {
  start: "select start_order_call($1::bigint, $2::uuid) as result",
  answer: "select answer_order_call($1::bigint, $2::uuid, $3::uuid) as result",
  end: "select end_order_call($1::bigint, $2::uuid, $3::uuid, $4::text) as result",
  get: "select get_order_call($1::bigint, $2::uuid) as result",
};

export const DIRECT_CALL_FUNCTIONS: CallStoreFunctions = {
  start: "select start_direct_call($1::bigint, $2::uuid) as result",
  answer: "select answer_direct_call($1::bigint, $2::uuid, $3::uuid) as result",
  end: "select end_direct_call($1::bigint, $2::uuid, $3::uuid, $4::text) as result",
  get: "select get_direct_call($1::bigint, $2::uuid) as result",
};

export function createOrderCallStore(
  sql: Sql,
  fns: CallStoreFunctions = ORDER_CALL_FUNCTIONS,
): OrderCallStore {
  return {
    start: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId))
        return err({ rejection: "CHAT_NOT_FOUND" });
      const result = await call(sql, fns.start, [input.telegramUserId, input.orderId]);
      if (!result.ok) return result;
      if (result.value.ok !== true) return err(rejectionFrom(result.value));
      const view = readCallView(result.value.call);
      const status = result.value.status;
      if (view === null || (status !== "started" && status !== "incoming")) return err(unavailable);
      return ok({ status, call: view });
    },
    answer: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId))
        return err({ rejection: "CHAT_NOT_FOUND" });
      const result = await call(sql, fns.answer, [
        input.telegramUserId,
        input.orderId,
        input.callId,
      ]);
      if (!result.ok) return result;
      if (result.value.ok !== true) return err(rejectionFrom(result.value));
      const view = readCallView(result.value.call);
      return view === null ? err(unavailable) : ok({ call: view });
    },
    end: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId))
        return err({ rejection: "CHAT_NOT_FOUND" });
      const result = await call(sql, fns.end, [
        input.telegramUserId,
        input.orderId,
        input.callId,
        input.reason,
      ]);
      if (!result.ok) return result;
      if (result.value.ok !== true) return err(rejectionFrom(result.value));
      const view = readCallView(result.value.call);
      return view === null ? err(unavailable) : ok({ call: view });
    },
    get: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId))
        return err({ rejection: "CHAT_NOT_FOUND" });
      const result = await call(sql, fns.get, [input.telegramUserId, input.orderId]);
      if (!result.ok) return result;
      if (result.value.ok !== true) return err(rejectionFrom(result.value));
      const myRole = readRole(result.value.my_role);
      if (myRole === null) return err(unavailable);
      if (result.value.call === null || result.value.call === undefined)
        return ok({ call: null, myRole });
      const view = readCallView(result.value.call);
      return view === null ? err(unavailable) : ok({ call: view, myRole });
    },
  };
}
