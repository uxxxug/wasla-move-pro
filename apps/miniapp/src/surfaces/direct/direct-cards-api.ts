/**
 * `WR-75` (ADR 0337) — عميلُ البطاقاتِ التنفيذيّةِ فوقَ `/v1/direct/:threadId/cards`.
 *
 * الحكمُ كلُّه في الخادم (`direct_cards_view` · `direct_card_command`): من يرى البطاقة، وما
 * يحقُّ له، وحالُها. هنا قراءةُ الشكلِ بلا ثقةٍ وحدَها — بطاقةٌ بحقلٍ غريبٍ تسقطُ ولا تُخمَّن.
 * لا تخزينَ محلّيًّا ألبتّة (لا `localStorage` ولا `sessionStorage` ولا IndexedDB): كلُّ عرضٍ
 * قراءةٌ طازجة، والفشلُ لا يُبقي بيانًا قديمًا.
 *
 * `404` ⇒ «لا بطاقات» (الرايةُ `DIRECT_CHAT_CARDS` مطفأةٌ، أو الغرفةُ ليست للمستخدم): لا شيءَ
 * يُرسَم، ولا نصَّ يُسمّي سببًا.
 */

import { ApiError, apiFetch } from "../../api/client.ts";

export type CardAction =
  | "day.checkin_present"
  | "day.checkin_absent"
  | "day.cancel"
  | "day.confirm"
  | "day.apologize"
  | "day.recover_move_order"
  | "day.link_move_order";

const ACTIONS: readonly CardAction[] = [
  "day.checkin_present",
  "day.checkin_absent",
  "day.cancel",
  "day.confirm",
  "day.apologize",
  "day.recover_move_order",
  "day.link_move_order",
];

export const CARD_REASON_MAX = 140;

export interface CardOrderView {
  readonly orderId: string;
  readonly status: string;
}

export interface RoutineDayCardView {
  readonly type: "routine_day";
  readonly ref: string;
  readonly label: string;
  readonly state: string;
  readonly present: boolean | null;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly actions: readonly CardAction[];
}

export interface MoveOrderCardView {
  readonly type: "move_order";
  readonly source: "order" | "handoff";
  readonly ref: string;
  readonly label: string | null;
  readonly order: CardOrderView | null;
  readonly actions: readonly CardAction[];
}

export type CardView = RoutineDayCardView | MoveOrderCardView;

export interface CardsSnapshot {
  readonly role: "rider" | "driver";
  readonly cards: readonly CardView[];
}

export interface CardActionInput {
  readonly type: CardView["type"];
  readonly ref: string;
  readonly action: CardAction;
  readonly expectedState: string | null;
  readonly reason: string | null;
  readonly orderId: string | null;
  /** معرّفُ المحاولة — يُعادُ نفسُه في «إعادة المحاولة» بعدَ فشلِ شبكة (للسجلِّ وحدَه في الخادم). */
  readonly clientActionId: string;
}

export type CardActionResult =
  | { readonly kind: "done" | "already" }
  | { readonly kind: "choose"; readonly candidates: readonly CardOrderView[] }
  | { readonly kind: "state_changed" }
  | { readonly kind: "gone" }
  | { readonly kind: "rejected"; readonly code: string };

export interface CardsApi {
  /** `null` ⇒ لا بطاقات تُرسَم (`404`). يرمي عندَ فشلِ الشبكةِ أو الخادم. */
  readonly read: (threadId: string) => Promise<CardsSnapshot | null>;
  readonly act: (threadId: string, input: CardActionInput) => Promise<CardActionResult>;
}

type Raw = Readonly<Record<string, unknown>>;

function record(value: unknown): Raw | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function actions(value: unknown): readonly CardAction[] | null {
  if (!Array.isArray(value)) return null;
  const out: CardAction[] = [];
  for (const item of value) {
    if (!ACTIONS.includes(item as CardAction)) return null;
    out.push(item as CardAction);
  }
  return out;
}

function order(value: unknown): CardOrderView | null {
  const raw = record(value);
  const orderId = text(raw?.orderId);
  const status = text(raw?.status);
  return orderId === null || status === null ? null : { orderId, status };
}

export function parseCard(value: unknown): CardView | null {
  const raw = record(value);
  if (raw === null) return null;
  const ref = text(raw.ref);
  const acts = actions(raw.actions);
  if (ref === null || acts === null) return null;
  if (raw.type === "routine_day") {
    const label = text(raw.label);
    const state = text(raw.state);
    const windowStart = text(raw.windowStart);
    const windowEnd = text(raw.windowEnd);
    if (label === null || state === null || windowStart === null || windowEnd === null) return null;
    const present = typeof raw.present === "boolean" ? raw.present : null;
    return {
      type: "routine_day",
      ref,
      label,
      state,
      present,
      windowStart,
      windowEnd,
      actions: acts,
    };
  }
  if (raw.type === "move_order") {
    if (raw.source !== "order" && raw.source !== "handoff") return null;
    const linked = raw.order === null || raw.order === undefined ? null : order(raw.order);
    if (raw.order !== null && raw.order !== undefined && linked === null) return null;
    // بطاقةُ طلبٍ قائمٍ بلا طلبٍ لا معنى لها.
    if (raw.source === "order" && linked === null) return null;
    return {
      type: "move_order",
      source: raw.source,
      ref,
      label: text(raw.label),
      order: linked,
      actions: acts,
    };
  }
  return null;
}

export function parseCards(value: unknown): CardsSnapshot | null {
  const raw = record(value);
  if (raw === null || (raw.role !== "rider" && raw.role !== "driver")) return null;
  if (!Array.isArray(raw.cards)) return null;
  const cards = raw.cards.flatMap((card) => {
    const parsed = parseCard(card);
    // بطاقةُ البديلِ للمالكِ وحدَه — تسقطُ في العميلِ أيضًا لو وصلت السائقَ (Fail-Closed).
    if (parsed?.type === "move_order" && parsed.source === "handoff" && raw.role !== "rider") {
      return [];
    }
    return parsed === null ? [] : [parsed];
  });
  return { role: raw.role, cards };
}

/** معرّفُ محاولةٍ جديدٌ: `[A-Za-z0-9_-]{8,64}` كما يفرضُه الخادم. */
export function newClientActionId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function path(threadId: string): string {
  return `/v1/direct/${encodeURIComponent(threadId)}/cards`;
}

async function read(threadId: string): Promise<CardsSnapshot | null> {
  try {
    const body = await apiFetch<unknown>(path(threadId));
    const parsed = parseCards(body);
    if (parsed === null) throw new Error("CARDS_MALFORMED");
    return parsed;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

async function act(threadId: string, input: CardActionInput): Promise<CardActionResult> {
  try {
    const body = record(
      await apiFetch<unknown>(`${path(threadId)}/actions`, {
        method: "POST",
        body: {
          type: input.type,
          ref: input.ref,
          action: input.action,
          expected_state: input.expectedState,
          reason: input.reason,
          order_id: input.orderId,
          client_action_id: input.clientActionId,
        },
      }),
    );
    if (body?.outcome === "already") return { kind: "already" };
    if (body?.outcome === "choose") {
      const candidates = (Array.isArray(body.candidates) ? body.candidates : []).flatMap((c) => {
        const parsed = order(c);
        return parsed === null ? [] : [parsed];
      });
      return { kind: "choose", candidates };
    }
    return { kind: "done" };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === "STATE_CHANGED") return { kind: "state_changed" };
      if (error.status === 404) return { kind: "gone" };
      return { kind: "rejected", code: error.code };
    }
    throw error;
  }
}

export const productionCardsApi: CardsApi = { read, act };
