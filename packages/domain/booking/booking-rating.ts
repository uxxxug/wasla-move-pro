/**
 * الغرض: قواعدُ تقييمِ الحجزِ النقيّة (البند `WR-90` · الشريحة 2 · `DEC-26`):
 *   لا تقييمَ إلّا لحجزٍ مكتمل، ويُقبَلُ إنشاؤه وتعديلُه حتّى
 *   `completedAt + نافذةُ التعديل`، ونافذةُ التعديلِ إعدادٌ مركزيٌّ
 *   (`booking_rating_edit_window_hours`، 72 افتراضًا بقرارِ المالك) لا ثابتٌ هنا.
 *   بعدَ النافذةِ لا يتدخّلُ إلّا المشرفُ بإخفاءٍ أو إظهارٍ وبسببٍ من قائمةٍ قياسيّة.
 * الحالة: منفّذ فعلياً — يستخدمُه البديلُ المرجعيُّ في الذاكرة؛ والقاعدةُ تفرضُ
 *   القواعدَ نفسَها في `rate_booking` و`moderate_booking_rating`.
 * ينتمي إلى: packages/domain/booking
 * يُستخدم من: `packages/infrastructure/booking/memory-booking-rating-repository.ts`
 *   · `packages/infrastructure/booking/postgres-booking-rating-repository.ts`.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Booking, BookingFailure } from "./booking-lifecycle.ts";

export const BOOKING_RATING_MIN_SCORE = 1;
export const BOOKING_RATING_MAX_SCORE = 5;
export const BOOKING_RATING_COMMENT_MAX = 1000;
export const BOOKING_RATING_RATER_MAX = 200;

export interface BookingRating {
  readonly id: string;
  readonly bookingId: string;
  readonly cityId: string;
  readonly raterRef: string;
  readonly score: number;
  readonly comment: string | null;
  readonly hidden: boolean;
  readonly editCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** آخرُ لحظةٍ يُقبَلُ فيها تعديلُ الطرف (حصرًا: عندَها تُغلَق). */
  readonly editClosesAt: Date;
}

export interface NormalizedRatingInput {
  readonly raterRef: string;
  readonly score: number;
  readonly comment: string | null;
}

function failure(code: BookingFailure["code"]): BookingFailure {
  return { code };
}

export function normalizeRatingInput(input: {
  readonly raterRef: string;
  readonly score: number;
  readonly comment?: string | null;
}): Result<NormalizedRatingInput, BookingFailure> {
  const raterRef = input.raterRef.trim();
  if (raterRef.length === 0 || raterRef.length > BOOKING_RATING_RATER_MAX) {
    return err(failure("INVALID_RATING"));
  }
  if (
    !Number.isInteger(input.score) ||
    input.score < BOOKING_RATING_MIN_SCORE ||
    input.score > BOOKING_RATING_MAX_SCORE
  ) {
    return err(failure("INVALID_RATING"));
  }
  const trimmed = (input.comment ?? "").trim();
  if (trimmed.length > BOOKING_RATING_COMMENT_MAX) return err(failure("INVALID_RATING"));
  return ok({ raterRef, score: input.score, comment: trimmed.length === 0 ? null : trimmed });
}

/** نهايةُ نافذةِ التعديل؛ تُرفَضُ النافذةُ غيرُ الموجبةِ لأنّها إعدادٌ مُفسَد. */
export function ratingEditClosesAt(
  booking: Booking,
  windowHours: number,
): Result<Date, BookingFailure> {
  if (booking.status !== "completed" || booking.completedAt === null) {
    return err(failure("BOOKING_NOT_COMPLETED"));
  }
  if (!Number.isFinite(windowHours) || windowHours <= 0) return err(failure("STORE_ERROR"));
  return ok(new Date(booking.completedAt.getTime() + windowHours * 3_600_000));
}

/** هل ما زالَ للطرفِ أن يُنشئَ أو يُعدِّل؟ الحدُّ حصريّ: عندَ `closesAt` يُغلَق. */
export function isRatingEditable(closesAt: Date, now: Date): boolean {
  return now.getTime() < closesAt.getTime();
}
