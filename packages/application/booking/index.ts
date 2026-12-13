/**
 * الغرض: واجهةُ نطاقِ التطبيقِ للحجزِ — الحالاتُ والمنفذُ (البند `WR-90`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/application/booking
 * يُستخدم من: `packages/infrastructure/booking` · اختباراتُ التطبيقِ والتكافؤ.
 * ملاحظات مستقبلية: تُضافُ حالةُ استخدامٍ جديدةٌ ههنا صراحةً، ولا يُعادُ تصديرُ
 *   ملفٍّ داخليٍّ بلا سبب.
 */

export { createBooking } from "./create-booking.ts";
export type {
  AddAvailabilityCommand,
  BookingRepository,
  CreateBookingCommand,
  CreateBookingOutcome,
  TransitionBookingOutcome,
} from "./ports.ts";
export type {
  BookingRatingOutcome,
  BookingRatingRepository,
  ModerateBookingRatingCommand,
  RateBookingCommand,
} from "./rating-ports.ts";
export { transitionBooking } from "./transition-booking.ts";
