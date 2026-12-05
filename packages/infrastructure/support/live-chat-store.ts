/**
 * الغرض: محوّلُ القاعدةِ لمحادثةِ الدعمِ المباشرةِ — كلُّ نداءٍ دالّةٌ ذرّيّةٌ واحدةٌ
 *   (`support_chat_*`) تحكمُ بالصلاحيةِ داخلَها؛ لا منطقَ قرارٍ ههنا.
 * الحالة: منفّذ فعلياً — 2026-11-16.
 * ينتمي إلى: packages/infrastructure/support
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/index.ts
 */

import type {
  LiveChatAudience,
  LiveChatListItem,
  LiveChatOpened,
  LiveChatOutcome,
  LiveChatPerson,
  LiveChatStore,
  LiveChatUserCard,
} from "../../application/support/live-chat.ts";
import type { LiveChatTarget } from "../../application/support/live-chat-links.ts";
import type { Sql } from "../db/client.ts";

type Row = Record<string, unknown>;

function asRow(value: unknown): Row | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Row)
    : null;
}

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

function date(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function audience(value: unknown): LiveChatAudience {
  return value === "driver" ? "driver" : "rider";
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(asRow).filter((r): r is Row => r !== null) : [];
}

/** ردُّ الدالّةِ: `{ok, error, ...}` — غيرُ المفهومِ عطلٌ يُرمى لا رفضٌ يُختلَق. */
async function call(fn: string, run: () => Promise<{ result: unknown }[]>): Promise<Row> {
  const result = await run();
  const envelope = asRow(result[0]?.result);
  if (envelope === null || typeof envelope.ok !== "boolean") {
    throw new Error(`ردّ ${fn} غير مفهوم`);
  }
  return envelope;
}

function rejected<T>(envelope: Row): LiveChatOutcome<T> {
  return { ok: false, error: String(envelope.error ?? "UNKNOWN") };
}

function userCard(raw: unknown): LiveChatUserCard {
  const r = asRow(raw) ?? {};
  return {
    id: String(r.id ?? ""),
    fullName: text(r.full_name) ?? "—",
    phone: text(r.phone),
    username: text(r.username),
    telegramId: text(r.telegram_id),
    language: text(r.language) ?? "ar",
    role: text(r.role) ?? "",
    audience: audience(r.audience),
    isBlocked: r.is_blocked === true,
    joinedAt: date(r.joined_at),
    lastActivity: date(r.last_activity),
    verification: text(r.verification),
    available: typeof r.available === "boolean" ? r.available : null,
  };
}

function person(r: Row): LiveChatPerson {
  return {
    id: String(r.id ?? ""),
    fullName: text(r.full_name) ?? "—",
    phone: text(r.phone),
    audience: audience(r.audience),
    lastActivity: date(r.last_activity),
  };
}

export function createLiveChatStore(sql: Sql): LiveChatStore {
  return {
    isStaff: async (staffTelegramId) => {
      const result = await sql<{ result: unknown }[]>`
        select is_support_actor(${staffTelegramId}::bigint) as result
      `;
      return asRow(result[0]?.result)?.ok === true;
    },

    open: async (staffTelegramId, target: LiveChatTarget) => {
      const e = await call(
        "support_chat_open",
        () => sql<{ result: unknown }[]>`
          select support_chat_open(
            ${staffTelegramId}::bigint, ${target.kind}::text, ${target.id}::text
          ) as result
        `,
      );
      if (e.ok !== true) return rejected<LiveChatOpened>(e);
      const ticket = asRow(e.ticket);
      const incident = asRow(e.incident);
      const order = asRow(e.order);
      return {
        ok: true,
        value: {
          conversationId: String(e.conversation_id),
          created: e.created === true,
          user: userCard(e.user),
          ticket:
            ticket === null
              ? null
              : {
                  id: String(ticket.id),
                  reference: text(ticket.reference),
                  type: text(ticket.type) ?? "",
                  status: text(ticket.status) ?? "",
                  message: text(ticket.message) ?? "",
                },
          incident:
            incident === null
              ? null
              : {
                  id: String(incident.id),
                  reason: text(incident.reason),
                  status: text(incident.status) ?? "",
                },
          order: order === null ? null : { id: String(order.id), status: text(order.status) ?? "" },
          recent: rows(e.recent).map((m) => ({
            direction: m.direction === "staff" ? ("staff" as const) : ("user" as const),
            body: String(m.body ?? ""),
          })),
        },
      };
    },

    staffMessage: async (staffTelegramId, body, updateId) => {
      const e = await call(
        "support_chat_staff_message",
        () => sql<{ result: unknown }[]>`
          select support_chat_staff_message(
            ${staffTelegramId}::bigint, ${body}::text, ${updateId}::bigint
          ) as result
        `,
      );
      if (e.ok !== true) return rejected(e);
      return {
        ok: true,
        value: {
          duplicate: e.duplicate === true,
          messageId: text(e.message_id),
          conversationId: String(e.conversation_id ?? ""),
          audience: e.audience === undefined ? null : audience(e.audience),
          userTelegramId: text(e.user_telegram_id),
          userLanguage: text(e.user_language) ?? "ar",
          userName: text(e.user_name) ?? "—",
        },
      };
    },

    userMessage: async (userTelegramId, aud, body, updateId) => {
      const e = await call(
        "support_chat_user_message",
        () => sql<{ result: unknown }[]>`
          select support_chat_user_message(
            ${userTelegramId}::bigint, ${aud}::text, ${body}::text, ${updateId}::bigint
          ) as result
        `,
      );
      if (e.ok !== true) return rejected(e);
      const staff = Array.isArray(e.staff_telegram_ids)
        ? e.staff_telegram_ids.map((id) => String(id)).filter((id) => /^\d{1,20}$/.test(id))
        : [];
      return {
        ok: true,
        value: {
          duplicate: e.duplicate === true,
          messageId: text(e.message_id),
          conversationId: String(e.conversation_id ?? ""),
          userName: text(e.user_name) ?? "—",
          userPhone: text(e.user_phone),
          audience: audience(e.audience ?? aud),
          staffTelegramIds: staff,
        },
      };
    },

    markDelivery: async (messageId, status) => {
      await sql`select support_chat_mark_delivery(${messageId}::uuid, ${status}::text)`;
    },

    close: async (staffTelegramId, conversationId) => {
      const e = await call(
        "support_chat_close",
        () => sql<{ result: unknown }[]>`
          select support_chat_close(${staffTelegramId}::bigint, ${conversationId}::uuid) as result
        `,
      );
      if (e.ok !== true) return rejected(e);
      return {
        ok: true,
        value: {
          conversationId: String(e.conversation_id),
          audience: audience(e.audience),
          userTelegramId: text(e.user_telegram_id),
          userLanguage: text(e.user_language) ?? "ar",
          userName: text(e.user_name) ?? "—",
        },
      };
    },

    listOpen: async (staffTelegramId) => {
      const e = await call(
        "support_chat_list_open",
        () => sql<{ result: unknown }[]>`
          select support_chat_list_open(${staffTelegramId}::bigint) as result
        `,
      );
      if (e.ok !== true) return rejected(e);
      const items: LiveChatListItem[] = rows(e.items).map((r) => ({
        id: String(r.id),
        audience: audience(r.audience),
        fullName: text(r.full_name) ?? "—",
        phone: text(r.phone),
        lastMessageAt: date(r.last_message_at),
        lastDirection:
          r.last_direction === "staff" ? "staff" : r.last_direction === "user" ? "user" : null,
      }));
      return { ok: true, value: { focus: text(e.focus), items } };
    },

    findUsers: async (staffTelegramId, query) => {
      const e = await call(
        "support_chat_find_users",
        () => sql<{ result: unknown }[]>`
          select support_chat_find_users(${staffTelegramId}::bigint, ${query}::text) as result
        `,
      );
      if (e.ok !== true) return rejected(e);
      return { ok: true, value: rows(e.items).map(person) };
    },

    inactive: async (staffTelegramId, aud, days) => {
      const e = await call(
        "support_chat_inactive_users",
        () => sql<{ result: unknown }[]>`
          select support_chat_inactive_users(
            ${staffTelegramId}::bigint, ${aud}::text, ${days}::integer
          ) as result
        `,
      );
      if (e.ok !== true) return rejected(e);
      return {
        ok: true,
        value: {
          days: Number(e.days ?? days),
          total: Number(e.total ?? 0),
          items: rows(e.items).map((r) => person({ ...r, audience: aud })),
        },
      };
    },
  };
}
