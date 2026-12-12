/**
 * الغرض: منفذُ تقييمِ الحجز (البند `WR-90` · الشريحة 2): تقييمُ حجزٍ مكتملٍ أو
 *   تعديلُه داخلَ النافذةِ المركزيّة، وإخفاءُ المشرفِ أو إظهارُه بسببٍ قياسيٍّ، وقراءة.
 * الحالة: منفَّذ فعلياً — تطبيقانِ: PostgreSQL (الحكمُ تحتَ قفلِ صفِّ الحجز) وبديلٌ
 *   في الذاكرة، ويُثبِتُ تكافؤَهما `tests/support/booking-rating-contract.ts`.
 * ينتمي إلى: packages/application/booking
 * يُستخدم من: `packages/infrastructure/booking/*-booking-rating-repository.ts` · اختباراتُ العقد.
 * يُتوقع أن يستخدمه لاحقاً: مسارُ الحجزِ في البوّابة («استكشف»).
 * ملاحظات مستقبلية: `raterRef` لا يُربَطُ بطرفِ الحجزِ بعد؛ يأتي ذلك معَ شريحةِ الأطراف.
 */

import type { BookingFailure } from "../../domain/booking/booking-lifecycle.ts";
import type { BookingRating } from "../../domain/booking/booking-rating.ts";
import type { Result } from "../../shared/result/index.ts";

export interface RateBookingCommand {
  readonly bookingId: string;
  readonly raterRef: string;
  readonly score: number;
  readonly comment?: string | null;
}

export interface ModerateBookingRatingCommand {
  readonly bookingId: string;
  readonly adminRef: string;
  /** من `booking_rating_admin_reasons` حصرًا؛ لا نصَّ حرًّا. */
  readonly reasonCode: string;
  readonly hidden: boolean;
}

export interface BookingRatingOutcome {
  readonly rating: BookingRating;
  readonly created: boolean;
  /** `false` = الطلبُ مطابقٌ للحالِ فلم يُكتَبْ شيءٌ ولا سطرُ تدقيق. */
  readonly changed: boolean;
}

export interface BookingRatingRepository {
  rate(input: RateBookingCommand): Promise<Result<BookingRatingOutcome, BookingFailure>>;
  moderate(
    input: ModerateBookingRatingCommand,
  ): Promise<Result<BookingRatingOutcome, BookingFailure>>;
  findByBooking(bookingId: string): Promise<Result<BookingRating | null, BookingFailure>>;
}
