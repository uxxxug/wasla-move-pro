/**
 * الغرض: واجهةُ تصديرِ منفذِ كتالوجِ القدرة (WR-89).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/application/catalog
 * يُستخدم من: `packages/infrastructure/catalog`.
 * يُتوقع أن يستخدمه لاحقاً: حالاتُ استخدامِ «استكشف» والحجز.
 * ملاحظات مستقبلية: لا شيء.
 */

export type {
  BookOfferingCommand,
  BookOfferingOutcome,
  CatalogFailure,
  CatalogRepository,
  CreateOfferingCommand,
  LinkedBooking,
  OfferingStatusOutcome,
  OfferingWindowCommand,
  RescheduleBookingCommand,
  RescheduleOutcome,
  SearchOfferingsQuery,
  UpsertServiceKindCommand,
} from "./ports.ts";
