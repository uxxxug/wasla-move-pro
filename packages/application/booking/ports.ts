/**
 * الغرض: منفذُ تخزينِ الحجزِ — إنشاءٌ ذرّيٌّ بمفتاحِ لا-تكرارٍ، وانتقالُ حالةٍ
 *   ذرّيٌّ، وإضافةُ نافذةِ توفّرٍ، وقراءةُ حجزٍ (البند `WR-90` · `ADR 0342`).
 * الحالة: منفَّذ فعلياً — تعريفُ منفذٍ وتطبيقانِ: PostgreSQL وبديلٌ في الذاكرة.
 * ينتمي إلى: packages/application/booking
 * يُستخدم من: `packages/application/booking/create-booking.ts` و`transition-booking.ts`
 *   · `packages/infrastructure/booking/*` · اختباراتُ التكافؤ.
 * يُتوقع أن يستخدمه لاحقاً: مسارُ الحجزِ في البوّابةِ حينَ يُعرَضُ في «استكشف».
 * ملاحظات مستقبلية: لا يُوسَّعُ المنفذُ بحقلِ جغرافيّ؛ `cityId` عمودُ العزلِ
 *   الإلزاميُّ في المستودعِ لا حقلُ جغرافيا جديد.
 *
 * ## لماذا الانتقالُ في المنفذِ لا في التطبيقِ وحدَه
 *   قراءةٌ ثمَّ كتابةٌ في التطبيقِ ليست ذرّيّةً: حجزانِ يؤكِّدانِ الحجزَ نفسَه في
 *   اللحظةِ نفسِها يقرآنِ `requested` كلاهما. فالحكمُ النهائيُّ في القاعدةِ تحتَ
 *   قفلِ الصفِّ، والتطبيقُ يقرأُ ليُعطي رمزَ رفضٍ مفهومًا قبلَ النداءِ لا ليُغني عنه.
 */

import type {
  AvailabilityWindow,
  Booking,
  BookingFailure,
  BookingStatus,
} from "../../domain/booking/booking-lifecycle.ts";
import type { Result } from "../../shared/result/index.ts";

export interface CreateBookingCommand {
  readonly cityId: string;
  readonly resourceRef: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly idempotencyKey: string;
}

export interface AddAvailabilityCommand {
  readonly cityId: string;
  readonly resourceRef: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface CreateBookingOutcome {
  readonly booking: Booking;
  /** `false` = المفتاحُ نفسُه أُعيدَ فلم تُكتَبْ نسخةٌ ثانية. */
  readonly created: boolean;
}

export interface TransitionBookingOutcome {
  readonly booking: Booking;
  /** `false` = الحالةُ المطلوبةُ هيَ الحاليّةُ نفسُها. */
  readonly changed: boolean;
}

export interface BookingRepository {
  addAvailability(
    input: AddAvailabilityCommand,
  ): Promise<Result<AvailabilityWindow, BookingFailure>>;
  create(input: CreateBookingCommand): Promise<Result<CreateBookingOutcome, BookingFailure>>;
  transition(
    bookingId: string,
    to: BookingStatus,
  ): Promise<Result<TransitionBookingOutcome, BookingFailure>>;
  findById(bookingId: string): Promise<Result<Booking | null, BookingFailure>>;
}
