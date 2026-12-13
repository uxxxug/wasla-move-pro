/**
 * الغرض: منفذُ كتالوجِ القدرةِ (WR-89) وربطُ الحجزِ به وإعادةُ الحجز (WR-90).
 * الحالة: منفَّذ فعلياً — تطبيقٌ واحدٌ على PostgreSQL (`packages/infrastructure/catalog`).
 * ينتمي إلى: packages/application/catalog
 * يُستخدم من: `packages/infrastructure/catalog/postgres-catalog-repository.ts`
 *   · `tests/integration/service-catalog-db.test.ts`.
 * يُتوقع أن يستخدمه لاحقاً: مساراتُ البوّابةِ لـ«استكشف» وحجزِ العرضِ وإعادةِ الحجز.
 * ملاحظات مستقبلية: لا بديلَ في الذاكرةِ بعد — الحكمُ كلُّه في القاعدة (قفلٌ وقيدُ
 *   استبعادٍ ومعاملةٌ فرعيّة)، وبديلٌ يُحاكيه بلا عقدِ تكافؤٍ حكمٌ ثانٍ بلا شاهد.
 *
 * ## لماذا `providerRef` في كلِّ أمرِ تعديل
 *   المزوّدُ لا يُعدِّلُ إلّا عرضَه؛ والتحقّقُ في القاعدةِ تحتَ قفلِ الصفِّ
 *   (`OFFERING_PROVIDER_MISMATCH`). ربطُ المرجعِ بحسابٍ موثَّقٍ عملُ WR-87.
 */

import type { Booking, BookingErrorCode } from "../../domain/booking/booking-lifecycle.ts";
import type {
  AttributeSpec,
  CatalogErrorCode,
  ExploreOffering,
  OfferingAttributes,
  OfferingStatus,
  ServiceOffering,
} from "../../domain/catalog/service-catalog.ts";
import type { Result } from "../../shared/result/index.ts";

export interface CatalogFailure {
  readonly code: CatalogErrorCode | BookingErrorCode;
}

export interface UpsertServiceKindCommand {
  readonly cityId: string;
  readonly code: string;
  readonly domainCode: string;
  readonly labelAr: string;
  readonly attributeSpec: AttributeSpec;
  readonly bookable: boolean;
  readonly isActive: boolean;
}

export interface CreateOfferingCommand {
  readonly cityId: string;
  readonly providerRef: string;
  readonly kindCode: string;
  readonly attributes: OfferingAttributes;
}

export interface OfferingWindowCommand {
  readonly offeringId: string;
  readonly providerRef: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface BookOfferingCommand {
  readonly offeringId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly idempotencyKey: string;
}

export interface RescheduleBookingCommand {
  readonly bookingId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly idempotencyKey: string;
}

export interface SearchOfferingsQuery {
  readonly cityId: string;
  readonly domainCode?: string;
  readonly kindCode?: string;
  /** مؤشّرُ الصفحةِ التالية: معرِّفُ آخرِ عنصرٍ في الصفحةِ السابقة. */
  readonly afterId?: string;
  readonly limit: number;
}

export interface LinkedBooking {
  readonly booking: Booking;
  readonly offeringId: string | null;
  readonly rebookedFrom: string | null;
}

export interface BookOfferingOutcome {
  readonly linked: LinkedBooking;
  /** `false` = المفتاحُ نفسُه أُعيدَ لهذا العرضِ فلم يُكتَبْ حجزٌ ثانٍ. */
  readonly created: boolean;
}

export interface RescheduleOutcome {
  readonly linked: LinkedBooking;
  readonly created: boolean;
  /** الحجزُ القديمُ بعدَ إلغائه؛ غائبٌ في إعادةِ الطلبِ المطابقة. */
  readonly previous: Booking | null;
}

export interface OfferingStatusOutcome {
  readonly offering: ServiceOffering;
  readonly changed: boolean;
}

export interface CatalogRepository {
  upsertKind(
    input: UpsertServiceKindCommand,
  ): Promise<Result<{ readonly code: string }, CatalogFailure>>;
  createOffering(input: CreateOfferingCommand): Promise<Result<ServiceOffering, CatalogFailure>>;
  setOfferingStatus(
    offeringId: string,
    providerRef: string,
    to: OfferingStatus,
  ): Promise<Result<OfferingStatusOutcome, CatalogFailure>>;
  addOfferingAvailability(
    input: OfferingWindowCommand,
  ): Promise<Result<{ readonly id: string }, CatalogFailure>>;
  bookOffering(input: BookOfferingCommand): Promise<Result<BookOfferingOutcome, CatalogFailure>>;
  rescheduleBooking(
    input: RescheduleBookingCommand,
  ): Promise<Result<RescheduleOutcome, CatalogFailure>>;
  searchOfferings(
    query: SearchOfferingsQuery,
  ): Promise<Result<readonly ExploreOffering[], CatalogFailure>>;
}
