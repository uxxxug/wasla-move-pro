/**
 * الغرض: آلةُ حالةِ الحجزِ ونافذتُه ونسبةُ التداخلِ — حكمٌ صرفٌ بلا قاعدةٍ ولا وقتِ
 *   حائطٍ (البند `WR-90` · `ADR 0342`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/domain/booking
 * يُستخدم من: `packages/application/booking` · `packages/infrastructure/booking`
 *   · اختباراتُ التكافؤِ بينَ الذاكرةِ وPostgreSQL.
 * يُتوقع أن يستخدمه لاحقاً: واجهةُ السوقِ حينَ تُعرَضُ الحجوزاتُ في «استكشف».
 * ملاحظات مستقبلية: لا تُضافُ حالةٌ إلى `BOOKING_STATUSES` بلا انتقالاتِها في
 *   `BOOKING_TRANSITIONS` وبلا تحديثِ قيدِ `bookings_status_valid` في القاعدةِ
 *   وقيدِ الاستبعادِ `bookings_no_overlap` في الهجرةِ نفسِها.
 *
 * ## الفترةُ نصفُ مفتوحةٍ `[startsAt, endsAt)`
 *   حجزٌ ينتهي في الساعةِ العاشرةِ وحجزٌ يبدأُ فيها **لا يتداخلان**: هذا هوَ عُرفُ
 *   `tstzrange(..., '[)')` في القاعدةِ، ومطابقتُه هنا شرطُ تكافؤِ البديلَينِ.
 *
 * ## الرفضُ قيمةٌ لا استثناء
 *   كلُّ حكمٍ يُعيدُ `Result`؛ فلا `throw` لخطأِ عملٍ متوقَّعٍ، ولا رسالةُ قاعدةٍ
 *   تُترجَمُ في الواجهة.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";

export const BOOKING_STATUSES = [
  "requested",
  "confirmed",
  "rejected",
  "cancelled",
  "completed",
  /** WR-97: طلبٌ معلَّقٌ انقضت مهلتُه دونَ تأكيد — يختمُه النظامُ لا المستخدم، ويُحرِّرُ موردَه. */
  "expired",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/**
 * الانتقالاتُ المسموحة. و`requested` لا تقفزُ إلى `completed`، و`cancelled`
 * و`completed` نهائيّتانِ: الحجزُ المنتهي لا يُعادُ فتحُه ولا يُلغى بعدَ إكمالِه.
 */
export const BOOKING_TRANSITIONS: Readonly<Record<BookingStatus, readonly BookingStatus[]>> = {
  requested: ["confirmed", "rejected", "cancelled"],
  confirmed: ["cancelled", "completed"],
  // WR-90 الشريحة 2: الرفضُ قرارُ المزوّدِ على طلبٍ معلَّقٍ فقط، نهائيٌّ ويُحرِّرُ الفترة.
  rejected: [],
  cancelled: [],
  completed: [],
  expired: [],
};

export const BOOKING_ERROR_CODES = [
  "INVALID_REQUEST",
  "INVALID_WINDOW",
  "INVALID_RESOURCE",
  "INVALID_IDEMPOTENCY_KEY",
  "OUTSIDE_AVAILABILITY",
  "BOOKING_OVERLAP",
  "IDEMPOTENCY_CONFLICT",
  "BOOKING_NOT_FOUND",
  "ILLEGAL_TRANSITION",
  "HOLD_EXPIRED",
  // WR-90 الشريحة 2 — التقييمُ بعدَ الإكمال.
  "BOOKING_NOT_COMPLETED",
  "RATING_WINDOW_CLOSED",
  "RATING_RATER_MISMATCH",
  "RATING_NOT_FOUND",
  "INVALID_RATING",
  "INVALID_ADMIN_REASON",
  "STORE_ERROR",
] as const;

export type BookingErrorCode = (typeof BOOKING_ERROR_CODES)[number];

export interface BookingFailure {
  readonly code: BookingErrorCode;
  readonly detail?: string;
}

export interface BookingWindow {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface Booking {
  readonly id: string;
  readonly cityId: string;
  readonly resourceRef: string;
  readonly window: BookingWindow;
  readonly status: BookingStatus;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** وقتُ الإكمالِ الفعليُّ، ومرساةُ نافذةِ التقييم؛ `null` لغيرِ المكتمل. */
  readonly completedAt: Date | null;
}

export interface AvailabilityWindow {
  readonly id: string;
  readonly cityId: string;
  readonly resourceRef: string;
  readonly window: BookingWindow;
  readonly createdAt: Date;
}

function failure(code: BookingErrorCode, detail?: string): BookingFailure {
  return detail === undefined ? { code } : { code, detail };
}

export function isBookingStatus(value: unknown): value is BookingStatus {
  return typeof value === "string" && (BOOKING_STATUSES as readonly string[]).includes(value);
}

/**
 * نافذةٌ مقبولةٌ: تاريخانِ صالحانِ وآخرٌ لاحقٌ للأوّلِ. ولا سقفَ مدّةٍ ههنا: السقفُ
 * قرارُ منتجٍ لم يُتَّخَذْ بعدُ، واختراعُه في النطاقِ حدٌّ بلا سند.
 */
export function makeBookingWindow(
  startsAt: Date,
  endsAt: Date,
): Result<BookingWindow, BookingFailure> {
  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime())) {
    return err(failure("INVALID_WINDOW"));
  }
  if (endsAt.getTime() <= startsAt.getTime()) return err(failure("INVALID_WINDOW"));
  return ok({ startsAt: new Date(startsAt.getTime()), endsAt: new Date(endsAt.getTime()) });
}

/** تقاطعُ نصفِ مفتوحٍ: `a.start < b.end && b.start < a.end`. */
export function windowsOverlap(a: BookingWindow, b: BookingWindow): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  if (from === to) return false;
  return BOOKING_TRANSITIONS[from].includes(to);
}

/**
 * حكمُ الانتقالِ على كائنِ الحجزِ. `to` مساوٍ للحالةِ الحاليّةِ ليسَ انتقالاً بل
 * إعادةُ طلبٍ مُطابِقةٌ، فيُعاد `changed: false` ولا يُكتبُ صفٌّ.
 */
export function transitionBookingStatus(
  booking: Booking,
  to: BookingStatus,
): Result<{ readonly status: BookingStatus; readonly changed: boolean }, BookingFailure> {
  if (booking.status === to) return ok({ status: to, changed: false });
  if (!canTransition(booking.status, to)) {
    return err(failure("ILLEGAL_TRANSITION", `${booking.status} → ${to}`));
  }
  return ok({ status: to, changed: true });
}

/** مرجعُ الموردِ نصٌّ مُقشَّرٌ بطولِ 1..200، والقاعدةُ تفرضُ الحدَّ نفسَه. */
export function normalizeResourceRef(value: string): Result<string, BookingFailure> {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 200) {
    return err(failure("INVALID_RESOURCE"));
  }
  return ok(normalized);
}

/** مفتاحُ لا-التكرارِ نصٌّ مُقشَّرٌ بطولِ 1..200، والقاعدةُ تفرضُ الحدَّ نفسَه. */
export function normalizeIdempotencyKey(value: string): Result<string, BookingFailure> {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 200) {
    return err(failure("INVALID_IDEMPOTENCY_KEY"));
  }
  return ok(normalized);
}
