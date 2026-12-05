/**
 * الغرض: محادثةُ الدعمِ المباشرةُ — منطقُ «فتح محادثة» بين فريقِ وصلةَ وأيِّ راكبٍ أو كابتن.
 *   الموظّفُ يكتبُ في بوتِ الدعمِ (@channel_wasla_bot) وتصلُ رسالتُه المستخدمَ عبرَ بوتِه هو،
 *   وردُّ المستخدمِ الحرُّ في بوتِه يعودُ إلى الموظّفِ عبرَ بوتِ الدعم.
 * الحالة: منفّذ فعلياً — طلبُ المالكِ 2026-11-16.
 * ينتمي إلى: packages/application/support
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/routes/support-webhook.ts ·
 *   apps/gateway/src/bots/{rider,driver} (عبرَ `SurfacePorts.liveChat`).
 *
 * ## الحدودُ المقصودة
 *
 * - **الصلاحيةُ في القاعدةِ لا هنا** (`is_support_actor` داخلَ كلِّ دالّةٍ): هذا الملفُّ لا
 *   يقرّرُ من الموظّفُ، يقرأُ الجوابَ فقط — فمن نُزِعَت صفتُه يُرَدُّ في المعاملةِ نفسِها.
 * - **النصُّ وحدَه**: معرّفُ ملفِّ تيليجرامَ خاصٌّ بالبوتِ الذي استلمَه، فصورةٌ وصلت بوتَ
 *   العميلِ لا يرسلُها بوتُ الدعمِ. ولا تنزيلَ لملفّاتِ المستخدمينَ بلا سياسةِ حفظٍ وحذف.
 * - **لا عملَ تجاريٌّ في المحادثةِ** (`ADR 0286`): تمريرُ نصٍّ بين طرفَينِ كالتفاوضِ — لا
 *   قرارَ ولا تغييرَ حالةِ طلبٍ أو اشتراك. القراراتُ تبقى على البطاقةِ واللوحة.
 * - **منعُ التكرارِ في القاعدة**: كلُّ رسالةٍ تُحفَظُ بمفتاحِ (البوت، رقمُ التحديث)، فإعادةُ
 *   تيليجرامَ للتحديثِ أو إعادةُ محاولةِ الحوارِ لا تُرسِلُ الرسالةَ مرّتَين.
 */

import { t } from "../../shared/i18n/index.ts";
import type { Keyboard } from "../bots/types.ts";
import { type LiveChatTarget, parseLiveChatPayload } from "./live-chat-links.ts";

export type LiveChatAudience = "rider" | "driver";

export interface LiveChatUserCard {
  readonly id: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly username: string | null;
  readonly telegramId: string | null;
  readonly language: string;
  readonly role: string;
  readonly audience: LiveChatAudience;
  readonly isBlocked: boolean;
  readonly joinedAt: Date | null;
  readonly lastActivity: Date | null;
  readonly verification: string | null;
  readonly available: boolean | null;
}

export interface LiveChatOpened {
  readonly conversationId: string;
  readonly created: boolean;
  readonly user: LiveChatUserCard;
  readonly ticket: {
    readonly id: string;
    readonly reference: string | null;
    readonly type: string;
    readonly status: string;
    readonly message: string;
  } | null;
  readonly incident: {
    readonly id: string;
    readonly reason: string | null;
    readonly status: string;
  } | null;
  readonly order: { readonly id: string; readonly status: string } | null;
  readonly recent: readonly { readonly direction: "staff" | "user"; readonly body: string }[];
}

export interface LiveChatStaffSent {
  readonly duplicate: boolean;
  readonly messageId: string | null;
  readonly conversationId: string;
  readonly audience: LiveChatAudience | null;
  readonly userTelegramId: string | null;
  readonly userLanguage: string;
  readonly userName: string;
}

export interface LiveChatUserSent {
  readonly duplicate: boolean;
  readonly messageId: string | null;
  readonly conversationId: string;
  readonly userName: string;
  readonly userPhone: string | null;
  readonly audience: LiveChatAudience;
  readonly staffTelegramIds: readonly string[];
}

export interface LiveChatClosed {
  readonly conversationId: string;
  readonly audience: LiveChatAudience;
  readonly userTelegramId: string | null;
  readonly userLanguage: string;
  readonly userName: string;
}

export interface LiveChatListItem {
  readonly id: string;
  readonly audience: LiveChatAudience;
  readonly fullName: string;
  readonly phone: string | null;
  readonly lastMessageAt: Date | null;
  readonly lastDirection: "staff" | "user" | null;
}

export interface LiveChatPerson {
  readonly id: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly audience: LiveChatAudience;
  readonly lastActivity?: Date | null;
}

/** نتيجةُ دالّةٍ ذرّيّةٍ: نجاحٌ بقيمةٍ أو رفضٌ برمزِ القاعدة. */
export type LiveChatOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

/** منفذُ القاعدة — كلُّ نداءٍ دالّةٌ ذرّيّةٌ تحكمُ بالصلاحيةِ داخلَها. الأعطالُ تُرمى. */
export interface LiveChatStore {
  isStaff(staffTelegramId: string): Promise<boolean>;
  open(staffTelegramId: string, target: LiveChatTarget): Promise<LiveChatOutcome<LiveChatOpened>>;
  staffMessage(
    staffTelegramId: string,
    body: string,
    updateId: number | null,
  ): Promise<LiveChatOutcome<LiveChatStaffSent>>;
  userMessage(
    userTelegramId: string,
    audience: LiveChatAudience,
    body: string,
    updateId: number | null,
  ): Promise<LiveChatOutcome<LiveChatUserSent>>;
  markDelivery(messageId: string, status: "sent" | "failed"): Promise<void>;
  close(staffTelegramId: string, conversationId: string): Promise<LiveChatOutcome<LiveChatClosed>>;
  listOpen(
    staffTelegramId: string,
  ): Promise<
    LiveChatOutcome<{ readonly focus: string | null; readonly items: readonly LiveChatListItem[] }>
  >;
  findUsers(
    staffTelegramId: string,
    query: string,
  ): Promise<LiveChatOutcome<readonly LiveChatPerson[]>>;
  inactive(
    staffTelegramId: string,
    audience: LiveChatAudience,
    days: number,
  ): Promise<
    LiveChatOutcome<{
      readonly days: number;
      readonly total: number;
      readonly items: readonly LiveChatPerson[];
    }>
  >;
}

/** الإرسالُ عبرَ تيليجرام: إلى الموظّفِ ببوتِ الدعمِ، وإلى المستخدمِ ببوتِه. */
export interface LiveChatMessenger {
  toStaff(chatId: string, text: string, keyboard: Keyboard | null): Promise<boolean>;
  toUser(audience: LiveChatAudience, chatId: string, text: string): Promise<boolean>;
  answerCallback?(callbackQueryId: string): Promise<void>;
}

export interface LiveChatDependencies {
  readonly store: LiveChatStore;
  readonly messenger: LiveChatMessenger;
  readonly now?: () => Date;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
}

/** ما يلزمُ من تحديثِ تيليجرامَ الخامِ لبوتِ الدعم. */
export interface StaffBotUpdate {
  readonly update_id?: number;
  readonly message?: {
    readonly message_id?: number;
    readonly chat?: { readonly id?: number | string; readonly type?: string };
    readonly from?: { readonly id?: number | string; readonly is_bot?: boolean };
    readonly text?: string;
    readonly photo?: unknown;
    readonly document?: unknown;
    readonly voice?: unknown;
  };
  readonly callback_query?: {
    readonly id?: string;
    readonly from?: { readonly id?: number | string };
    readonly data?: string;
    readonly message?: {
      readonly chat?: { readonly id?: number | string; readonly type?: string };
    };
  };
}

/** لغةُ واجهةِ الموظّفينَ — لغةُ القروباتِ نفسُها. */
const STAFF_LANGUAGE = "ar";
const CALLBACK_PREFIX = "lc:";
const DEFAULT_INACTIVE_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** أزرارُ القائمةِ الدائمةِ ← أوامرُها. النصُّ من القاموسِ نفسِه فلا يتباعد. */
function menuCommandFor(text: string): string | null {
  const tr = t(STAFF_LANGUAGE);
  const map: Record<string, string> = {
    [tr("support_chat.menu_chats")]: "/chats",
    [tr("support_chat.menu_find")]: "/find",
    [tr("support_chat.menu_inactive_drivers")]: "/drivers",
    [tr("support_chat.menu_inactive_riders")]: "/riders",
    [tr("support_chat.menu_end")]: "/end",
  };
  return map[text.trim()] ?? null;
}

export function staffMenuKeyboard(): Keyboard {
  const tr = t(STAFF_LANGUAGE);
  return {
    kind: "reply",
    persistent: true,
    rows: [
      [tr("support_chat.menu_chats"), tr("support_chat.menu_find")],
      [tr("support_chat.menu_inactive_drivers"), tr("support_chat.menu_inactive_riders")],
      [tr("support_chat.menu_end")],
    ],
  };
}

function idText(value: number | string | undefined): string | null {
  if (value === undefined) return null;
  const text = String(value);
  return /^-?\d{1,20}$/.test(text) ? text : null;
}

/** تاريخٌ بتوقيتِ السعوديّةِ (UTC+3 ثابت) ومعه «منذ كم يوم». */
export function describeInstant(value: Date | null, now: Date, language = STAFF_LANGUAGE): string {
  const tr = t(language);
  if (value === null) return tr("support_chat.never");
  const shifted = new Date(value.getTime() + 3 * 60 * 60 * 1000);
  const date = shifted.toISOString().slice(0, 10);
  const days = Math.floor((now.getTime() - value.getTime()) / 86_400_000);
  if (days <= 0) return `${date} (${tr("support_chat.today")})`;
  return `${date} (${tr("support_chat.days_ago", { days })})`;
}

function audienceLabel(audience: LiveChatAudience): string {
  return t(STAFF_LANGUAGE)(
    audience === "driver" ? "support_chat.audience_driver" : "support_chat.audience_rider",
  );
}

function errorText(code: string): string {
  const tr = t(STAFF_LANGUAGE);
  const key = `support_chat.error_${code.toLowerCase()}`;
  const text = tr(key);
  return text === key ? tr("support_chat.error_generic", { code }) : text;
}

function excerpt(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function conversationButtons(conversationId: string): Keyboard {
  const tr = t(STAFF_LANGUAGE);
  return {
    kind: "inline",
    rows: [
      [
        { label: tr("support_chat.button_reply"), data: `${CALLBACK_PREFIX}f:${conversationId}` },
        { label: tr("support_chat.button_end"), data: `${CALLBACK_PREFIX}x:${conversationId}` },
      ],
    ],
  };
}

function personButtons(people: readonly LiveChatPerson[]): Keyboard | null {
  if (people.length === 0) return null;
  const tr = t(STAFF_LANGUAGE);
  return {
    kind: "inline",
    rows: people.map((person) => [
      {
        label: tr("support_chat.button_open_person", { name: excerpt(person.fullName, 28) }),
        data: `${CALLBACK_PREFIX}u:${person.id}`,
      },
    ]),
  };
}

function inactiveFilterRow(audience: LiveChatAudience): { label: string; data: string }[] {
  const code = audience === "driver" ? "d" : "r";
  return [3, 7, 14, 30].map((days) => ({
    label: t(STAFF_LANGUAGE)("support_chat.button_days", { days }),
    data: `${CALLBACK_PREFIX}i:${code}:${days}`,
  }));
}

export function describeOpened(opened: LiveChatOpened, now: Date): string {
  const tr = t(STAFF_LANGUAGE);
  const user = opened.user;
  const lines: string[] = [
    tr(opened.created ? "support_chat.opened_new" : "support_chat.opened_resumed", {
      name: user.fullName,
      audience: audienceLabel(user.audience),
    }),
    tr("support_chat.user_phone", { phone: user.phone ?? "—" }),
    tr("support_chat.user_telegram", {
      telegram: user.username === null ? (user.telegramId ?? "—") : `@${user.username}`,
    }),
    tr("support_chat.user_activity", {
      last: describeInstant(user.lastActivity, now),
      joined: describeInstant(user.joinedAt, now),
    }),
  ];
  if (user.audience === "driver") {
    lines.push(
      tr("support_chat.user_driver_state", {
        verification: user.verification ?? "—",
        available:
          user.available === true
            ? tr("support_chat.available_yes")
            : tr("support_chat.available_no"),
      }),
    );
  }
  if (user.isBlocked) lines.push(tr("support_chat.user_blocked"));
  if (opened.ticket !== null) {
    lines.push(
      "",
      tr("support_chat.context_ticket", {
        reference: opened.ticket.reference ?? opened.ticket.id.slice(0, 8),
        status: opened.ticket.status,
        message: excerpt(opened.ticket.message),
      }),
    );
  }
  if (opened.incident !== null) {
    lines.push(
      tr("support_chat.context_incident", {
        incident: opened.incident.id.slice(0, 8),
        reason: opened.incident.reason ?? "—",
        status: opened.incident.status,
      }),
    );
  }
  if (opened.order !== null) {
    lines.push(
      tr("support_chat.context_order", {
        order: opened.order.id.slice(0, 8),
        status: opened.order.status,
      }),
    );
  }
  if (opened.recent.length > 0) {
    lines.push("", tr("support_chat.recent_title"));
    for (const item of opened.recent) {
      lines.push(
        `${item.direction === "staff" ? tr("support_chat.recent_staff") : tr("support_chat.recent_user")}: ${excerpt(item.body, 120)}`,
      );
    }
  }
  lines.push("", tr("support_chat.opened_hint", { audience: audienceLabel(user.audience) }));
  return lines.join("\n");
}

/** نصُّ رسالةِ الموظّفِ كما تصلُ المستخدمَ — بلغتِه هو. */
export function userIncomingText(language: string, body: string): string {
  return t(language)("support_chat.user_incoming", { text: body });
}

export interface LiveChatConsole {
  /** تحديثُ بوتِ الدعمِ — كلُّ الردودِ تُرسَلُ من داخلِه. */
  handleStaffUpdate(update: StaffBotUpdate): Promise<void>;
  /**
   * نصٌّ حرٌّ من مستخدمٍ في بوتِه. `relayed` ⇒ وصلَ إلى المحادثةِ المفتوحةِ معه (والردُّ
   * عليه إقرارٌ قصير)، `none` ⇒ لا محادثةَ (يمضي السطحُ كما كانَ)، `null` ⇒ تعذّرت القراءة.
   */
  relayFromUser(
    audience: LiveChatAudience,
    telegramUserId: string,
    text: string,
    updateId: number | null,
  ): Promise<"relayed" | "none" | null>;
  /**
   * إرسالٌ من لوحةِ الإدارةِ في المتصفّح: يفتحُ (أو يستأنفُ) المحادثةَ مع المستخدمِ ويرسلُ النصَّ
   * إليه ببوتِه، ويضعُ المحادثةَ في بوتِ الدعمِ للموظّفِ نفسِه فتصلُه الردودُ هناك.
   * الصلاحيّةُ تُفحَصُ في القاعدةِ كما في البوت (admin/support)، والتدقيقُ نفسُه.
   */
  sendFromPanel(staffTelegramId: string, userId: string, body: string): Promise<PanelSendResult>;
}

export type PanelSendResult =
  | { readonly ok: true; readonly delivered: boolean; readonly userName: string }
  | { readonly ok: false; readonly error: string };

export function createLiveChatConsole(deps: LiveChatDependencies): LiveChatConsole {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const tr = t(STAFF_LANGUAGE);
  // زرُّ «🔎 بحث» بلا عبارةٍ يجعلُ النصَّ التاليَ عبارةَ بحثٍ (دقيقتانِ) — لئلّا يُرسَلَ رقمُ
  // الجوّالِ المكتوبُ بعدَه إلى المستخدمِ صاحبِ المحادثةِ الحاليّةِ بالخطأ.
  const pendingFind = new Map<string, number>();
  const FIND_WINDOW_MS = 120_000;

  const say = async (chatId: string, text: string, keyboard: Keyboard | null = null) => {
    const sent = await deps.messenger.toStaff(chatId, text, keyboard);
    if (!sent) log("support_chat.staff_send_failed", {});
  };

  const openTarget = async (staffId: string, chatId: string, target: LiveChatTarget) => {
    const opened = await deps.store.open(staffId, target);
    if (!opened.ok) {
      await say(chatId, errorText(opened.error));
      return;
    }
    log("support_chat.opened", { kind: target.kind, created: opened.value.created });
    await say(
      chatId,
      describeOpened(opened.value, now()),
      conversationButtons(opened.value.conversationId),
    );
  };

  const listChats = async (staffId: string, chatId: string) => {
    const listed = await deps.store.listOpen(staffId);
    if (!listed.ok) {
      await say(chatId, errorText(listed.error));
      return;
    }
    const { items, focus } = listed.value;
    if (items.length === 0) {
      await say(chatId, tr("support_chat.list_empty"), staffMenuKeyboard());
      return;
    }
    const lines = [tr("support_chat.list_title", { count: items.length })];
    items.forEach((item, index) => {
      lines.push(
        tr("support_chat.list_line", {
          n: index + 1,
          name: item.fullName,
          audience: audienceLabel(item.audience),
          waiting: item.lastDirection === "user" ? tr("support_chat.list_waiting") : "",
          focus: item.id === focus ? tr("support_chat.list_focus") : "",
          at: describeInstant(item.lastMessageAt, now()),
        }),
      );
    });
    await say(chatId, lines.join("\n"), {
      kind: "inline",
      rows: items.map((item) => [
        {
          label: tr("support_chat.button_open_person", { name: excerpt(item.fullName, 28) }),
          data: `${CALLBACK_PREFIX}f:${item.id}`,
        },
      ]),
    });
  };

  const listInactive = async (
    staffId: string,
    chatId: string,
    audience: LiveChatAudience,
    days: number,
  ) => {
    const found = await deps.store.inactive(staffId, audience, days);
    if (!found.ok) {
      await say(chatId, errorText(found.error));
      return;
    }
    const { items, total } = found.value;
    const title = tr(
      audience === "driver"
        ? "support_chat.inactive_title_drivers"
        : "support_chat.inactive_title_riders",
      { days: found.value.days, total },
    );
    const lines = [title];
    if (items.length === 0) lines.push(tr("support_chat.inactive_none"));
    items.forEach((person, index) => {
      lines.push(
        tr("support_chat.person_line", {
          n: index + 1,
          name: person.fullName,
          phone: person.phone ?? "—",
          last: describeInstant(person.lastActivity ?? null, now()),
        }),
      );
    });
    if (total > items.length) lines.push(tr("support_chat.inactive_more", { shown: items.length }));
    const people = personButtons(items);
    await say(chatId, lines.join("\n"), {
      kind: "inline",
      rows: [...(people?.kind === "inline" ? people.rows : []), inactiveFilterRow(audience)],
    });
  };

  const findUsers = async (staffId: string, chatId: string, query: string) => {
    if (query.trim() === "") {
      pendingFind.set(staffId, now().getTime() + FIND_WINDOW_MS);
      await say(chatId, tr("support_chat.find_usage"));
      return;
    }
    pendingFind.delete(staffId);
    const found = await deps.store.findUsers(staffId, query.trim());
    if (!found.ok) {
      await say(chatId, errorText(found.error));
      return;
    }
    if (found.value.length === 0) {
      await say(chatId, tr("support_chat.find_none", { query: excerpt(query, 40) }));
      return;
    }
    const lines = [tr("support_chat.find_title", { count: found.value.length })];
    found.value.forEach((person, index) => {
      lines.push(
        tr("support_chat.find_line", {
          n: index + 1,
          name: person.fullName,
          audience: audienceLabel(person.audience),
          phone: person.phone ?? "—",
        }),
      );
    });
    await say(chatId, lines.join("\n"), personButtons(found.value));
  };

  const closeConversation = async (
    staffId: string,
    chatId: string,
    conversationId: string | null,
  ) => {
    let target = conversationId;
    if (target === null) {
      const listed = await deps.store.listOpen(staffId);
      if (!listed.ok) {
        await say(chatId, errorText(listed.error));
        return;
      }
      target = listed.value.focus;
    }
    if (target === null) {
      await say(chatId, tr("support_chat.end_no_focus"));
      return;
    }
    const closed = await deps.store.close(staffId, target);
    if (!closed.ok) {
      await say(chatId, errorText(closed.error));
      return;
    }
    const value = closed.value;
    let notified = false;
    if (value.userTelegramId !== null) {
      notified = await deps.messenger
        .toUser(
          value.audience,
          value.userTelegramId,
          t(value.userLanguage)("support_chat.user_closed"),
        )
        .catch(() => false);
    }
    log("support_chat.closed", { notified });
    await say(
      chatId,
      tr(notified ? "support_chat.end_done" : "support_chat.end_done_unnotified", {
        name: value.userName,
      }),
      staffMenuKeyboard(),
    );
  };

  const sendToUser = async (
    staffId: string,
    chatId: string,
    body: string,
    updateId: number | null,
  ) => {
    const sent = await deps.store.staffMessage(staffId, body, updateId);
    if (!sent.ok) {
      await say(chatId, errorText(sent.error), staffMenuKeyboard());
      return;
    }
    const value = sent.value;
    if (value.duplicate) return;
    if (value.userTelegramId === null || value.audience === null || value.messageId === null) {
      await say(chatId, errorText("USER_UNREACHABLE"));
      return;
    }
    const delivered = await deps.messenger
      .toUser(value.audience, value.userTelegramId, userIncomingText(value.userLanguage, body))
      .catch(() => false);
    await deps.store.markDelivery(value.messageId, delivered ? "sent" : "failed").catch(() => {});
    log("support_chat.staff_message", { delivered });
    await say(
      chatId,
      tr(delivered ? "support_chat.sent_ok" : "support_chat.sent_failed", { name: value.userName }),
    );
  };

  const handleText = async (
    staffId: string,
    chatId: string,
    text: string,
    updateId: number | null,
  ) => {
    const trimmed = text.trim();
    const viaMenu = menuCommandFor(trimmed);
    const findUntil = pendingFind.get(staffId);
    if (findUntil !== undefined) {
      pendingFind.delete(staffId);
      if (viaMenu === null && !trimmed.startsWith("/") && findUntil >= now().getTime()) {
        await findUsers(staffId, chatId, trimmed);
        return;
      }
    }
    const commandText = viaMenu ?? trimmed;
    if (commandText.startsWith("/")) {
      const [head = "", ...rest] = commandText.split(/\s+/);
      const command = head.toLowerCase().replace(/@.*$/, "");
      const argument = rest.join(" ");
      switch (command) {
        case "/start": {
          const target = parseLiveChatPayload(rest[0] ?? null);
          if (target !== null) {
            await openTarget(staffId, chatId, target);
            return;
          }
          await say(chatId, tr("support_chat.welcome"), staffMenuKeyboard());
          return;
        }
        case "/help":
        case "/menu":
          await say(chatId, tr("support_chat.welcome"), staffMenuKeyboard());
          return;
        case "/chats":
          await listChats(staffId, chatId);
          return;
        case "/find":
          await findUsers(staffId, chatId, argument);
          return;
        case "/drivers":
        case "/riders": {
          const days = Number.parseInt(rest[0] ?? "", 10);
          await listInactive(
            staffId,
            chatId,
            command === "/drivers" ? "driver" : "rider",
            Number.isFinite(days) && days > 0 ? days : DEFAULT_INACTIVE_DAYS,
          );
          return;
        }
        case "/end":
          await closeConversation(staffId, chatId, null);
          return;
        default:
          await say(chatId, tr("support_chat.unknown_command"), staffMenuKeyboard());
          return;
      }
    }
    await sendToUser(staffId, chatId, text, updateId);
  };

  const handleCallback = async (staffId: string, chatId: string, data: string) => {
    if (!data.startsWith(CALLBACK_PREFIX)) return;
    const [, action = "", a = "", b = ""] = data.split(":");
    if (action === "f" && UUID.test(a)) {
      await openTarget(staffId, chatId, { kind: "c", id: a });
      return;
    }
    if (action === "u" && UUID.test(a)) {
      await openTarget(staffId, chatId, { kind: "u", id: a });
      return;
    }
    if (action === "x" && UUID.test(a)) {
      await closeConversation(staffId, chatId, a);
      return;
    }
    if (action === "i" && (a === "d" || a === "r")) {
      const days = Number.parseInt(b, 10);
      await listInactive(
        staffId,
        chatId,
        a === "d" ? "driver" : "rider",
        Number.isFinite(days) && days > 0 ? days : DEFAULT_INACTIVE_DAYS,
      );
      return;
    }
    if (action === "l") await listChats(staffId, chatId);
  };

  return {
    handleStaffUpdate: async (update) => {
      const updateId = typeof update.update_id === "number" ? update.update_id : null;
      const callback = update.callback_query;
      if (callback !== undefined) {
        if (callback.id !== undefined && deps.messenger.answerCallback !== undefined) {
          await deps.messenger.answerCallback(callback.id).catch(() => {});
        }
        const staffId = idText(callback.from?.id);
        const chat = callback.message?.chat;
        const chatId = idText(chat?.id);
        if (staffId === null || chatId === null || chat?.type !== "private") return;
        if (!(await deps.store.isStaff(staffId))) {
          await say(chatId, tr("support_chat.not_staff"));
          return;
        }
        await handleCallback(staffId, chatId, callback.data ?? "");
        return;
      }
      const message = update.message;
      if (message === undefined) return;
      const chat = message.chat;
      const staffId = idText(message.from?.id);
      const chatId = idText(chat?.id);
      // القروباتُ والقنواتُ لا تُخدَمُ: المحادثةُ في الخاصِّ وحدَه.
      if (staffId === null || chatId === null || chat?.type !== "private") return;
      if (message.from?.is_bot === true) return;
      if (!(await deps.store.isStaff(staffId))) {
        await say(chatId, tr("support_chat.not_staff"));
        return;
      }
      if (typeof message.text !== "string" || message.text.trim() === "") {
        await say(chatId, tr("support_chat.text_only"));
        return;
      }
      await handleText(staffId, chatId, message.text, updateId);
    },

    relayFromUser: async (audience, telegramUserId, text, updateId) => {
      let stored: LiveChatOutcome<LiveChatUserSent>;
      try {
        stored = await deps.store.userMessage(telegramUserId, audience, text, updateId);
      } catch (error) {
        log("support_chat.user_relay_failed", { detail: String(error) });
        return null;
      }
      if (!stored.ok) return "none";
      const value = stored.value;
      if (value.duplicate || value.messageId === null) return "relayed";
      const header = tr("support_chat.staff_incoming", {
        name: value.userName,
        audience: audienceLabel(value.audience),
        phone: value.userPhone ?? "—",
        text,
      });
      let delivered = 0;
      for (const staffChat of value.staffTelegramIds) {
        const ok = await deps.messenger
          .toStaff(staffChat, header, conversationButtons(value.conversationId))
          .catch(() => false);
        if (ok) delivered++;
      }
      await deps.store
        .markDelivery(value.messageId, delivered > 0 ? "sent" : "failed")
        .catch(() => {});
      log("support_chat.user_message", { delivered, recipients: value.staffTelegramIds.length });
      return "relayed";
    },

    sendFromPanel: async (staffTelegramId, userId, body) => {
      const text = body.trim();
      if (text === "" || text.length > 4000) return { ok: false, error: "MESSAGE_INVALID" };
      const opened = await deps.store.open(staffTelegramId, { kind: "u", id: userId });
      if (!opened.ok) return { ok: false, error: opened.error };
      const sent = await deps.store.staffMessage(staffTelegramId, text, null);
      if (!sent.ok) return { ok: false, error: sent.error };
      const value = sent.value;
      if (value.userTelegramId === null || value.audience === null || value.messageId === null) {
        return { ok: false, error: "USER_UNREACHABLE" };
      }
      const delivered = await deps.messenger
        .toUser(value.audience, value.userTelegramId, userIncomingText(value.userLanguage, text))
        .catch(() => false);
      await deps.store.markDelivery(value.messageId, delivered ? "sent" : "failed").catch(() => {});
      log("support_chat.panel_message", { delivered });
      // نسخةٌ في بوتِ الدعمِ: بطاقةُ المستخدمِ وما أُرسِلَ، فيُكمِلُ الموظّفُ من هاتفِه وتصلُه الردود.
      await say(
        staffTelegramId,
        `${describeOpened(opened.value, now())}\n\n${tr("support_chat.panel_sent", {
          text: excerpt(text, 600),
          status: tr(delivered ? "support_chat.sent_ok" : "support_chat.sent_failed", {
            name: value.userName,
          }),
        })}`,
        conversationButtons(opened.value.conversationId),
      ).catch(() => {});
      return { ok: true, delivered, userName: value.userName };
    },
  };
}
