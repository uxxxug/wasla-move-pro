/**
 * الغرض: `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّةُ في المحادثةِ المباشرة: الأنواعُ والأفعالُ وشكلُ الطلبِ والجواب.
 * الحالة: منفّذ فعلياً — `WR-75`.
 * ينتمي إلى: domain/direct-cards
 * يُستخدم من: `packages/application/direct-cards/` والبوّابةِ والواجهة.
 *
 * القاعدةُ مرجعُ الحقيقة (`direct_cards_view`/`direct_card_command`): هذه الوحدةُ تقرأُ ما أعادته بلا ثقة
 * (`Fail-Closed`: نوعٌ أو فعلٌ مجهولٌ يسقط) وتتحقّقُ من شكلِ الطلب، ولا تحكمُ في صلاحيّة.
 */

export const DIRECT_CARD_TYPES = ["routine_day", "move_order"] as const;
export type DirectCardType = (typeof DIRECT_CARD_TYPES)[number];

/** الأفعالُ المغلقة. لا `day.complete` ولا `link` على بطاقةِ اليوم، ولا إنشاءَ ولا إلغاءَ لطلب. */
export const DIRECT_CARD_ACTIONS = [
  "day.checkin_present",
  "day.checkin_absent",
  "day.cancel",
  "day.confirm",
  "day.apologize",
  "day.recover_move_order",
  "day.link_move_order",
] as const;
export type DirectCardAction = (typeof DIRECT_CARD_ACTIONS)[number];

/** أفعالٌ تحملُ سببًا إلزاميًّا (≤ 140 حرفًا كـ`mobility_command`). */
export const REASON_ACTIONS: readonly DirectCardAction[] = ["day.cancel", "day.apologize"];
export const CARD_REASON_MAX = 140;

/** معرّفُ فعلِ العميل: للسجلّاتِ وحدَها (لا جدولَ تكرار) — حروفٌ وأرقامٌ و`-_` بطولٍ 8–64. */
export const CLIENT_ACTION_ID = /^[A-Za-z0-9_-]{8,64}$/;

export const ROUTINE_DAY_CARD_STATES = [
  "SCHEDULED",
  "CHECKIN_OPEN",
  "DRIVER_CONFIRMED",
  "HANDED_OFF_TO_MOVE",
  "COMPLETED",
  "SKIPPED",
  "CANCELLED_WITH_REASON",
] as const;
export type RoutineDayCardState = (typeof ROUTINE_DAY_CARD_STATES)[number];

export interface CardOrder {
  readonly orderId: string;
  readonly status: string;
  readonly updatedAt: string | null;
}

export interface RoutineDayCard {
  readonly type: "routine_day";
  readonly ref: string;
  readonly label: string;
  readonly state: RoutineDayCardState;
  readonly present: boolean | null;
  readonly reason: string | null;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly actions: readonly DirectCardAction[];
}

export interface MoveOrderCard {
  readonly type: "move_order";
  /** `order`: طلبٌ قائمٌ بين الطرفين (٢أ). `handoff`: يومٌ سُلِّمَ إلى Move، للمالكِ وحدَه (٢ب). */
  readonly source: "order" | "handoff";
  readonly ref: string;
  readonly label: string | null;
  readonly state: RoutineDayCardState | null;
  readonly order: CardOrder | null;
  readonly actions: readonly DirectCardAction[];
}

export type DirectCard = RoutineDayCard | MoveOrderCard;

export interface DirectCardsView {
  readonly role: "rider" | "driver";
  readonly cards: readonly DirectCard[];
}

export interface DirectCardActionRequest {
  readonly type: DirectCardType;
  readonly ref: string;
  readonly action: DirectCardAction;
  readonly expectedState: RoutineDayCardState | null;
  readonly reason: string | null;
  readonly orderId: string | null;
  readonly clientActionId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: رفضُ محارفِ التحكّمِ هو المقصود.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** شكلُ طلبِ الفعل؛ أيُّ حقلٍ ناقصٍ أو زائدِ الطولِ أو فيه محرفُ تحكّم ⇒ `null` (`400`). */
export function parseCardActionRequest(body: unknown): DirectCardActionRequest | null {
  if (!isRecord(body)) return null;
  const { type, ref, action, expected_state, reason, order_id, client_action_id } = body;
  if (!oneOf(DIRECT_CARD_TYPES, type) || !isUuid(ref) || !oneOf(DIRECT_CARD_ACTIONS, action)) {
    return null;
  }
  if (typeof client_action_id !== "string" || !CLIENT_ACTION_ID.test(client_action_id)) return null;
  let expected: RoutineDayCardState | null = null;
  if (expected_state !== undefined && expected_state !== null) {
    if (!oneOf(ROUTINE_DAY_CARD_STATES, expected_state)) return null;
    expected = expected_state;
  }
  let why: string | null = null;
  if (REASON_ACTIONS.includes(action)) {
    if (typeof reason !== "string" || CONTROL.test(reason)) return null;
    why = reason.trim();
    if (why.length === 0 || [...why].length > CARD_REASON_MAX) return null;
  } else if (reason !== undefined && reason !== null) {
    return null;
  }
  let order: string | null = null;
  if (action === "day.link_move_order") {
    if (!isUuid(order_id)) return null;
    order = order_id.toLowerCase();
  } else if (order_id !== undefined && order_id !== null) {
    return null;
  }
  if (
    type === "move_order" &&
    action !== "day.recover_move_order" &&
    action !== "day.link_move_order"
  ) {
    return null;
  }
  return {
    type,
    ref: ref.toLowerCase(),
    action,
    expectedState: expected,
    reason: why,
    orderId: order,
    clientActionId: client_action_id,
  };
}

function readActions(value: unknown): DirectCardAction[] {
  return Array.isArray(value) ? value.filter((a) => oneOf(DIRECT_CARD_ACTIONS, a)) : [];
}

function readOrder(value: unknown): CardOrder | null {
  if (!isRecord(value) || !isUuid(value.order_id) || typeof value.status !== "string") return null;
  return {
    orderId: value.order_id,
    status: value.status,
    updatedAt: typeof value.updated_at === "string" ? value.updated_at : null,
  };
}

/** إسقاطُ القاعدة كما وصل: ما لا يُفهَمُ يسقطُ ولا يُعرَض (`Fail-Closed`). */
export function readCardsView(raw: unknown): DirectCardsView | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  if (raw.role !== "rider" && raw.role !== "driver") return null;
  const cards: DirectCard[] = [];
  for (const item of Array.isArray(raw.cards) ? raw.cards : []) {
    if (!isRecord(item) || !isUuid(item.ref)) continue;
    if (item.type === "routine_day") {
      if (!oneOf(ROUTINE_DAY_CARD_STATES, item.state)) continue;
      if (typeof item.window_start !== "string" || typeof item.window_end !== "string") continue;
      cards.push({
        type: "routine_day",
        ref: item.ref,
        label: typeof item.label === "string" ? item.label : "",
        state: item.state,
        present: typeof item.present === "boolean" ? item.present : null,
        reason: typeof item.reason === "string" ? item.reason : null,
        windowStart: item.window_start,
        windowEnd: item.window_end,
        actions: readActions(item.actions),
      });
    } else if (item.type === "move_order") {
      if (item.source !== "order" && item.source !== "handoff") continue;
      // بطاقةُ البديلِ للمالكِ وحدَه: إن وصلَت السائقَ فخطأٌ في الخادم، والواجهةُ لا تعرضُها.
      if (item.source === "handoff" && raw.role !== "rider") continue;
      const order = readOrder(item.order);
      if (item.source === "order" && order === null) continue;
      cards.push({
        type: "move_order",
        source: item.source,
        ref: item.ref,
        label: typeof item.label === "string" ? item.label : null,
        state: oneOf(ROUTINE_DAY_CARD_STATES, item.state) ? item.state : null,
        order,
        actions: item.source === "handoff" ? readActions(item.actions) : [],
      });
    }
  }
  return { role: raw.role, cards };
}

export type DirectCardOutcome =
  | { readonly kind: "done"; readonly state: RoutineDayCardState | null }
  | { readonly kind: "already"; readonly state: RoutineDayCardState | null }
  | {
      readonly kind: "choose";
      readonly candidates: readonly { readonly orderId: string; readonly status: string }[];
    }
  | { readonly kind: "state_changed"; readonly state: RoutineDayCardState | null }
  | { readonly kind: "not_found" }
  | { readonly kind: "rejected"; readonly reason: string };

/** جوابُ `direct_card_command` بلا ثقة. */
export function readCardOutcome(raw: unknown): DirectCardOutcome | null {
  if (!isRecord(raw)) return null;
  const state = oneOf(ROUTINE_DAY_CARD_STATES, raw.state) ? raw.state : null;
  if (raw.ok === true) {
    if (raw.outcome === "already") return { kind: "already", state };
    if (raw.outcome === "choose") {
      const candidates = (Array.isArray(raw.candidates) ? raw.candidates : []).flatMap((c) =>
        isRecord(c) && isUuid(c.order_id) && typeof c.status === "string"
          ? [{ orderId: c.order_id, status: c.status }]
          : [],
      );
      return { kind: "choose", candidates };
    }
    return { kind: "done", state };
  }
  if (raw.ok !== false || typeof raw.reason !== "string") return null;
  if (raw.reason === "CARD_NOT_FOUND") return { kind: "not_found" };
  if (raw.reason === "STATE_CHANGED") return { kind: "state_changed", state };
  return { kind: "rejected", reason: raw.reason };
}
