/**
 * الغرض: حالاتُ استخدامِ سوقِ Move عبرَ الشبكة (`WR-89` الكتالوجُ والعروض · `WR-90` الحجزُ
 *   والتقييم): الكتالوجُ، والاستكشاف، وتفصيلُ عرض، و«سوقي»، وتفصيلُ حجز، وأوامرُ الكتابةِ السبعة.
 * الحالة: منفّذ فعلياً — `WR-89` الشريحة 2.
 * ينتمي إلى: application/catalog
 * يُستخدم من: `apps/gateway/src/routes/move-market.ts`. العقد: `docs/wasla-pro/21-move-api.md`.
 *
 * ## الحدُّ بينَ الطبقات
 *   القاعدةُ تحكمُ (`move_*` في `20261215150100`): الطرفُ والمدينةُ والانتقالاتُ والتداخلُ
 *   واللا-تكرارُ ونافذةُ التقييم. هذه الطبقةُ تتحقّقُ من شكلِ المُدخَلِ قبلَ أن يبلغَ القاعدة
 *   (قائمةٌ مغلقةٌ ومفاتيحُ مُعلَنةٌ ومعرّفاتٌ وأوقاتٌ قانونيّة)، وسببٌ خارجَ القائمةِ المغلقةِ عطلٌ
 *   لا نجاح (`Fail-Closed`). والهويّةُ من الجلسةِ وحدَها: لا يُقبَلُ معرّفُ حسابٍ ولا مدينةٌ من الجسم.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";

export const MOVE_COMMANDS = [
  "create_offering",
  "set_offering_status",
  "add_availability",
  "book_offering",
  "reschedule_booking",
  "transition_booking",
  "rate_booking",
  "register_resource",
  "link_resource",
  "unlink_resource",
  "retire_resource",
] as const;
export type MoveCommandType = (typeof MOVE_COMMANDS)[number];

export const OFFERING_TARGET_STATUSES = ["published", "paused", "archived"] as const;
/** WR-96: أنواعُ المواردِ التشغيليّةِ الحصريّة — مطابقةٌ لقيدِ `move_resources_kind_valid`. */
export const RESOURCE_KINDS = ["vehicle", "driver", "equipment", "team"] as const;
export const RESOURCE_MAX_TURNAROUND_MINUTES = 1440;

export const BOOKING_TARGET_STATUSES = ["confirmed", "rejected", "cancelled", "completed"] as const;

export type MoveCommand =
  | {
      readonly type: "create_offering";
      readonly kindCode: string;
      readonly attributes: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: "set_offering_status";
      readonly offeringId: string;
      readonly to: (typeof OFFERING_TARGET_STATUSES)[number];
    }
  | {
      readonly type: "add_availability";
      readonly offeringId: string;
      readonly startsAt: string;
      readonly endsAt: string;
    }
  | {
      readonly type: "book_offering";
      readonly offeringId: string;
      readonly startsAt: string;
      readonly endsAt: string;
      readonly idempotencyKey: string;
    }
  | {
      readonly type: "reschedule_booking";
      readonly bookingId: string;
      readonly startsAt: string;
      readonly endsAt: string;
      readonly idempotencyKey: string;
    }
  | {
      readonly type: "transition_booking";
      readonly bookingId: string;
      readonly to: (typeof BOOKING_TARGET_STATUSES)[number];
    }
  | { readonly type: "rate_booking"; readonly bookingId: string; readonly score: number }
  | {
      readonly type: "register_resource";
      readonly kind: (typeof RESOURCE_KINDS)[number];
      readonly subjectRef: string;
      readonly turnaroundMinutes: number;
    }
  | { readonly type: "link_resource"; readonly offeringId: string; readonly resourceId: string }
  | { readonly type: "unlink_resource"; readonly offeringId: string; readonly resourceId: string }
  | { readonly type: "retire_resource"; readonly resourceId: string };

export interface MoveExploreQuery {
  readonly domain: string | null;
  readonly kind: string | null;
  readonly after: string | null;
  readonly limit: number;
}

export interface MoveStoreFailure {
  readonly code: "MOVE_STORE_FAILED";
}

/** المنفذ: كلُّ نداءٍ عبارةٌ واحدةٌ لدالّةِ `move_*`، والقيمةُ جوابُها كما هوَ. */
export interface MoveMarketStore {
  catalog(userId: string): Promise<Result<unknown, MoveStoreFailure>>;
  explore(userId: string, query: MoveExploreQuery): Promise<Result<unknown, MoveStoreFailure>>;
  offering(userId: string, offeringId: string): Promise<Result<unknown, MoveStoreFailure>>;
  booking(userId: string, bookingId: string): Promise<Result<unknown, MoveStoreFailure>>;
  overview(userId: string): Promise<Result<unknown, MoveStoreFailure>>;
  resources(userId: string): Promise<Result<unknown, MoveStoreFailure>>;
  command(userId: string, command: MoveCommand): Promise<Result<unknown, MoveStoreFailure>>;
}

/** أسبابُ القاعدةِ المعلَنةُ في العقد — وما سواها عطلٌ (`MOVE_STORE_NOT_AVAILABLE`). */
export const MOVE_REASONS = [
  "ACCOUNT_NOT_FOUND",
  "OFFERING_NOT_FOUND",
  "BOOKING_NOT_FOUND",
  "NOT_ALLOWED",
  "SELF_BOOKING",
  "INVALID_REQUEST",
  "UNKNOWN_KIND",
  "KIND_INACTIVE",
  "INVALID_ATTRIBUTES",
  "INVALID_WINDOW",
  "INVALID_IDEMPOTENCY_KEY",
  "INVALID_RATING",
  "OFFERING_NOT_BOOKABLE",
  "OUTSIDE_AVAILABILITY",
  "BOOKING_OVERLAP",
  "IDEMPOTENCY_CONFLICT",
  "ILLEGAL_TRANSITION",
  "ILLEGAL_OFFERING_TRANSITION",
  "BOOKING_NOT_COMPLETED",
  "BOOKING_NOT_STARTED",
  "RATING_WINDOW_CLOSED",
  "RATING_RATER_MISMATCH",
  "RESOURCE_NOT_FOUND",
  "RESOURCE_TAKEN",
  "RESOURCE_RETIRED",
  "RESOURCE_IN_USE",
  "RESOURCE_CONFLICT",
  "HOLD_EXPIRED",
] as const;
export type MoveReason = (typeof MOVE_REASONS)[number];
export type MovePublicError = MoveReason | "MOVE_STORE_NOT_AVAILABLE";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z][a-z0-9_]{1,63}$/;
const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** مفتاحُ اللا-تكرار: يولّدُه العميلُ عشوائيًّا (UUID مثلًا)، فالقصيرُ قابلٌ للتصادمِ بينَ الحسابات. */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,128}$/;
/** ISO-8601 بمنطقةٍ زمنيّةٍ صريحة — وقتٌ بلا منطقةٍ يُفسَّرُ بمنطقةِ الخادمِ فيُحجَزُ غيرُ ما قُصِد. */
const SUBJECT_REF = /^[A-Za-z0-9:_-]{1,120}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
export const MOVE_MAX_ATTRIBUTES = 20;
export const MOVE_EXPLORE_DEFAULT_LIMIT = 20;
export const MOVE_EXPLORE_MAX_LIMIT = 50;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const isInstant = (value: unknown): value is string =>
  typeof value === "string" && INSTANT.test(value) && !Number.isNaN(Date.parse(value));

/** المفاتيحُ مُعلَنةٌ حرفًا: مفتاحٌ زائدٌ أو ناقصٌ ⇒ الجسمُ مرفوض. */
function exactKeys(body: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(body);
  return present.length === keys.length && keys.every((k) => Object.hasOwn(body, k));
}

function attributesOf(value: unknown): Readonly<Record<string, unknown>> | null {
  const attrs = record(value);
  if (attrs === null) return null;
  const keys = Object.keys(attrs);
  if (keys.length > MOVE_MAX_ATTRIBUTES || !keys.every((k) => ATTRIBUTE_KEY.test(k))) return null;
  return attrs;
}

/** يقرأُ أمرًا واحدًا من الجسم، أو `null` لكلِّ شكلٍ غيرِ معلَن. */
export function parseMoveCommand(value: unknown): MoveCommand | null {
  const body = record(value);
  if (body === null || typeof body.type !== "string") return null;
  switch (body.type) {
    case "create_offering": {
      if (!exactKeys(body, ["type", "kindCode", "attributes"])) return null;
      const attributes = attributesOf(body.attributes);
      if (typeof body.kindCode !== "string" || !CODE.test(body.kindCode) || attributes === null)
        return null;
      return { type: "create_offering", kindCode: body.kindCode, attributes };
    }
    case "set_offering_status": {
      if (!exactKeys(body, ["type", "offeringId", "to"]) || !isUuid(body.offeringId)) return null;
      const to = OFFERING_TARGET_STATUSES.find((s) => s === body.to);
      return to === undefined
        ? null
        : { type: "set_offering_status", offeringId: body.offeringId, to };
    }
    case "add_availability": {
      if (!exactKeys(body, ["type", "offeringId", "startsAt", "endsAt"])) return null;
      if (!isUuid(body.offeringId) || !isInstant(body.startsAt) || !isInstant(body.endsAt))
        return null;
      return {
        type: "add_availability",
        offeringId: body.offeringId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
      };
    }
    case "book_offering": {
      if (!exactKeys(body, ["type", "offeringId", "startsAt", "endsAt", "idempotencyKey"]))
        return null;
      if (!isUuid(body.offeringId) || !isInstant(body.startsAt) || !isInstant(body.endsAt))
        return null;
      if (typeof body.idempotencyKey !== "string" || !IDEMPOTENCY_KEY.test(body.idempotencyKey))
        return null;
      return {
        type: "book_offering",
        offeringId: body.offeringId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        idempotencyKey: body.idempotencyKey,
      };
    }
    case "reschedule_booking": {
      if (!exactKeys(body, ["type", "bookingId", "startsAt", "endsAt", "idempotencyKey"]))
        return null;
      if (!isUuid(body.bookingId) || !isInstant(body.startsAt) || !isInstant(body.endsAt))
        return null;
      if (typeof body.idempotencyKey !== "string" || !IDEMPOTENCY_KEY.test(body.idempotencyKey))
        return null;
      return {
        type: "reschedule_booking",
        bookingId: body.bookingId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        idempotencyKey: body.idempotencyKey,
      };
    }
    case "transition_booking": {
      if (!exactKeys(body, ["type", "bookingId", "to"]) || !isUuid(body.bookingId)) return null;
      const to = BOOKING_TARGET_STATUSES.find((s) => s === body.to);
      return to === undefined
        ? null
        : { type: "transition_booking", bookingId: body.bookingId, to };
    }
    case "rate_booking": {
      if (!exactKeys(body, ["type", "bookingId", "score"]) || !isUuid(body.bookingId)) return null;
      const score = body.score;
      if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5)
        return null;
      return { type: "rate_booking", bookingId: body.bookingId, score };
    }
    case "register_resource": {
      if (!exactKeys(body, ["type", "kind", "subjectRef", "turnaroundMinutes"])) return null;
      const kind = RESOURCE_KINDS.find((k) => k === body.kind);
      const minutes = body.turnaroundMinutes;
      if (kind === undefined || typeof body.subjectRef !== "string") return null;
      if (!SUBJECT_REF.test(body.subjectRef) || body.subjectRef.startsWith("erased:")) return null;
      if (typeof minutes !== "number" || !Number.isInteger(minutes)) return null;
      if (minutes < 0 || minutes > RESOURCE_MAX_TURNAROUND_MINUTES) return null;
      return {
        type: "register_resource",
        kind,
        subjectRef: body.subjectRef,
        turnaroundMinutes: minutes,
      };
    }
    case "link_resource":
    case "unlink_resource": {
      if (!exactKeys(body, ["type", "offeringId", "resourceId"])) return null;
      if (!isUuid(body.offeringId) || !isUuid(body.resourceId)) return null;
      return { type: body.type, offeringId: body.offeringId, resourceId: body.resourceId };
    }
    case "retire_resource": {
      if (!exactKeys(body, ["type", "resourceId"]) || !isUuid(body.resourceId)) return null;
      return { type: "retire_resource", resourceId: body.resourceId };
    }
    default:
      return null;
  }
}

/** معاملاتُ الاستكشاف من سلسلةِ الاستعلام، أو `null` لقيمةٍ غيرِ قانونيّة. */
export function parseExploreQuery(query: {
  readonly domain?: string | undefined;
  readonly kind?: string | undefined;
  readonly after?: string | undefined;
  readonly limit?: string | undefined;
}): MoveExploreQuery | null {
  const domain = query.domain ?? null;
  const kind = query.kind ?? null;
  const after = query.after ?? null;
  if (domain !== null && !CODE.test(domain)) return null;
  if (kind !== null && !CODE.test(kind)) return null;
  if (after !== null && !UUID.test(after)) return null;
  let limit = MOVE_EXPLORE_DEFAULT_LIMIT;
  if (query.limit !== undefined) {
    if (!/^[0-9]{1,3}$/.test(query.limit)) return null;
    limit = Number(query.limit);
    if (limit < 1 || limit > MOVE_EXPLORE_MAX_LIMIT) return null;
  }
  return { domain, kind, after, limit };
}

export const isMoveId = isUuid;

/** جوابُ القاعدةِ إلى نتيجة: `ok:true` بلا المفتاح، وسببٌ معلَنٌ خطأ، وما سوى ذلك عطل. */
function outcomeOf(
  value: Result<unknown, MoveStoreFailure>,
  required: readonly string[],
): Result<Record<string, unknown>, MovePublicError> {
  if (!value.ok) return err("MOVE_STORE_NOT_AVAILABLE");
  const row = record(value.value);
  if (row === null || typeof row.ok !== "boolean") return err("MOVE_STORE_NOT_AVAILABLE");
  if (row.ok !== true) {
    const reason = row.error;
    if (typeof reason === "string" && (MOVE_REASONS as readonly string[]).includes(reason)) {
      return err(reason as MoveReason);
    }
    return err("MOVE_STORE_NOT_AVAILABLE");
  }
  const { ok: _ok, ...rest } = row;
  if (!required.every((key) => Object.hasOwn(rest, key))) return err("MOVE_STORE_NOT_AVAILABLE");
  return ok(rest);
}

export async function readMoveCatalog(store: MoveMarketStore, userId: string) {
  return outcomeOf(await store.catalog(userId), ["domains", "kinds"]);
}

export async function exploreMove(store: MoveMarketStore, userId: string, query: MoveExploreQuery) {
  return outcomeOf(await store.explore(userId, query), ["items"]);
}

export async function readMoveOffering(store: MoveMarketStore, userId: string, offeringId: string) {
  return outcomeOf(await store.offering(userId, offeringId), ["offering", "availability", "busy"]);
}

export async function readMoveBooking(store: MoveMarketStore, userId: string, bookingId: string) {
  return outcomeOf(await store.booking(userId, bookingId), ["booking", "offering", "rating"]);
}

export async function readMoveOverview(store: MoveMarketStore, userId: string) {
  return outcomeOf(await store.overview(userId), ["offerings", "bookings", "incoming"]);
}

export async function readMoveResources(store: MoveMarketStore, userId: string) {
  return outcomeOf(await store.resources(userId), ["resources"]);
}

const COMMAND_RESULT_KEYS: Readonly<Record<MoveCommandType, readonly string[]>> = {
  create_offering: ["offering"],
  set_offering_status: ["offering"],
  add_availability: ["window"],
  book_offering: ["created", "booking"],
  reschedule_booking: ["created", "booking", "previous"],
  transition_booking: ["changed", "booking"],
  rate_booking: ["created", "changed", "rating"],
  register_resource: ["created", "resource"],
  link_resource: ["changed", "resource", "offering_id"],
  unlink_resource: ["changed", "resource", "offering_id"],
  retire_resource: ["changed", "resource"],
};

export async function runMoveCommand(store: MoveMarketStore, userId: string, command: MoveCommand) {
  return outcomeOf(await store.command(userId, command), COMMAND_RESULT_KEYS[command.type]);
}
