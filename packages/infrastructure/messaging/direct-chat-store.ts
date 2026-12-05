/**
 * `WR-55` (ADR 0317) — محوِّلُ القاعدةِ للسائقينَ المفضّلينَ والمحادثةِ المباشرة.
 *
 * يُنادي دوالَّ `20261120150000` وحدَها (`rider_direct_thread` · `set_direct_thread_setting` ·
 * `list_rider_direct_threads` · `list_driver_direct_clients` · `list_rider_ride_drivers`).
 * وموجِّهُ المحادثةِ (`createRoutingChatStore`) يجمعُ مخزنَ الطلبِ ومخزنَ المباشرةِ للقناةِ
 * الآنيّة: المعرِّفُ إمّا طلبٌ وإمّا علاقة، ولا يلتقيان.
 */

import type {
  DirectChatStore,
  DirectListItem,
  DirectStoreError,
  DirectStoreRejection,
} from "../../application/messaging/direct-chat.ts";
import type {
  OrderChatStore,
  OrderChatStoreError,
} from "../../application/messaging/order-chat.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

const TELEGRAM_ID_PATTERN = /^[0-9]{1,19}$/;

const REJECTIONS: readonly DirectStoreRejection[] = [
  "NOT_FOUND",
  "CHAT_NOT_FOUND",
  "ACTION_INVALID",
  "SETTING_INVALID",
];

type Payload = Record<string, unknown>;

const unavailable: DirectStoreError = { reason: "STORE_ERROR" };
const malformed: DirectStoreError = { reason: "MALFORMED_RESULT" };

function isRecord(value: unknown): value is Payload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function call(
  sql: Sql,
  query: string,
  params: readonly unknown[],
): Promise<Result<Payload, DirectStoreError>> {
  try {
    const rows = await sql.unsafe<{ result: unknown }[]>(query, params as never[]);
    const result = rows[0]?.result;
    if (!isRecord(result)) return err(malformed);
    if (result.ok !== true) {
      const code = result.error;
      if (typeof code === "string" && (REJECTIONS as readonly string[]).includes(code)) {
        return err({ rejection: code as DirectStoreRejection });
      }
      return err(malformed);
    }
    return ok(result);
  } catch {
    return err(unavailable);
  }
}

function itemsOf(payload: Payload): Result<readonly DirectListItem[], DirectStoreError> {
  const items = payload.items;
  if (!Array.isArray(items) || !items.every(isRecord)) return err(malformed);
  return ok(items);
}

export function createDirectChatStore(sql: Sql): DirectChatStore {
  return {
    thread: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId)) return err({ rejection: "NOT_FOUND" });
      const result = await call(
        sql,
        "select rider_direct_thread($1::bigint, $2::uuid, $3::uuid, $4::text) as result",
        [input.telegramUserId, input.orderId, input.driverId, input.action],
      );
      if (!result.ok) return result;
      const threadId = result.value.thread_id;
      const state = result.value.state;
      if (threadId !== null && typeof threadId !== "string") return err(malformed);
      return ok({ threadId, state: isRecord(state) ? state : null });
    },
    setting: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId))
        return err({ rejection: "CHAT_NOT_FOUND" });
      const result = await call(
        sql,
        "select set_direct_thread_setting($1::bigint, $2::uuid, $3::text, $4::boolean) as result",
        [input.telegramUserId, input.threadId, input.setting, input.enabled],
      );
      if (!result.ok) return result;
      const state = result.value.state;
      return isRecord(state) ? ok({ state }) : err(malformed);
    },
    riderThreads: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId)) return err({ rejection: "NOT_FOUND" });
      const result = await call(sql, "select list_rider_direct_threads($1::bigint) as result", [
        input.telegramUserId,
      ]);
      return result.ok ? itemsOf(result.value) : result;
    },
    driverClients: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId)) return err({ rejection: "NOT_FOUND" });
      const result = await call(sql, "select list_driver_direct_clients($1::bigint) as result", [
        input.telegramUserId,
      ]);
      return result.ok ? itemsOf(result.value) : result;
    },
    rideDrivers: async (input) => {
      if (!TELEGRAM_ID_PATTERN.test(input.telegramUserId)) return err({ rejection: "NOT_FOUND" });
      const result = await call(
        sql,
        "select list_rider_ride_drivers($1::bigint, $2::uuid[]) as result",
        [input.telegramUserId, input.orderIds],
      );
      return result.ok ? itemsOf(result.value) : result;
    },
  };
}

function notFound(error: OrderChatStoreError): boolean {
  return "rejection" in error && error.rejection === "CHAT_NOT_FOUND";
}

/**
 * موجِّهُ المحادثةِ للقناةِ الآنيّة: يسألُ مخزنَ الطلبِ أوّلاً، فإن قالَ «لا محادثة» سألَ
 * المباشرة. «لا محادثة» من الاثنَين تبقى «لا محادثة» — فلا فرقَ يُكشَفُ بينَ ما لا يوجدُ وما ليسَ لك.
 */
export function createRoutingChatStore(
  primary: OrderChatStore,
  fallback: OrderChatStore,
): OrderChatStore {
  async function route<T>(
    run: (store: OrderChatStore) => Promise<Result<T, OrderChatStoreError>>,
  ): Promise<Result<T, OrderChatStoreError>> {
    const first = await run(primary);
    if (first.ok || !notFound(first.error)) return first;
    return run(fallback);
  }
  return {
    list: (input) => route((store) => store.list(input)),
    post: (input) => route((store) => store.post(input)),
    markRead: (input) => route((store) => store.markRead(input)),
    deleteMessage: (input) => route((store) => store.deleteMessage(input)),
    touchPresence: (input) => route((store) => store.touchPresence(input)),
  };
}

/** `WR-72` (ADR 0334) — مكالمةٌ أنهاها الحظرُ في غرفةٍ مباشرة: معرّفاتٌ فقط، لبثِّ `call:state ended`. */
export interface DirectBlockEndedCall {
  readonly threadId: string;
  readonly callId: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `WR-72` — يقرأُ `direct_chat_block_ended_calls` بعدَ أمرِ حظرٍ ناجح. المرفوضُ شكلُه يُسقَطُ، والعطبُ قائمةٌ فارغة:
 * الحظرُ نفسُه نافذٌ في القاعدةِ ولا يتوقّفُ على هذا البثّ.
 */
export function createDirectBlockEndedCallsReader(
  sql: Sql,
): (userId: string) => Promise<readonly DirectBlockEndedCall[]> {
  return async (userId) => {
    if (!UUID_PATTERN.test(userId)) return [];
    try {
      const rows = await sql.unsafe<{ result: unknown }[]>(
        "select direct_chat_block_ended_calls($1::uuid) as result",
        [userId],
      );
      const list = rows[0]?.result;
      if (!Array.isArray(list)) return [];
      const calls: DirectBlockEndedCall[] = [];
      for (const item of list) {
        if (!isRecord(item)) continue;
        const threadId = item.thread_id;
        const callId = item.call_id;
        if (typeof threadId !== "string" || !UUID_PATTERN.test(threadId)) continue;
        if (typeof callId !== "string" || !UUID_PATTERN.test(callId)) continue;
        calls.push({ threadId: threadId.toLowerCase(), callId: callId.toLowerCase() });
      }
      return calls;
    } catch {
      return [];
    }
  };
}
