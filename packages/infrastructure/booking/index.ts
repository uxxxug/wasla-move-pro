/**
 * الغرض: محوّلاتُ تخزينِ الحجزِ — PostgreSQL للإنتاجِ، والذاكرةُ بديلٌ مرجعيٌّ
 *   للاختبار (البند `WR-90`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/booking
 * يُستخدم من: اختباراتِ التكافؤِ والتزامنِ اليومَ، ومسارِ الحجزِ حينَ يُركَّب.
 * ملاحظات مستقبلية: لا يُركَّبُ بديلُ الذاكرةِ في الإنتاجِ؛ ولا يُستورَدُ من
 *   شيفرةِ تشغيلٍ إلّا PostgreSQL.
 */

export { createMemoryBookingRatingRepository } from "./memory-booking-rating-repository.ts";
export { createMemoryBookingRepository } from "./memory-booking-repository.ts";
export { createPostgresBookingRatingRepository } from "./postgres-booking-rating-repository.ts";
export { createPostgresBookingRepository } from "./postgres-booking-repository.ts";
