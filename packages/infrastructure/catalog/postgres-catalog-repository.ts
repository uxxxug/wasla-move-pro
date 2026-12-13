/**
 * الغرض: محوّلُ منفذِ الكتالوجِ على PostgreSQL — يُنادي دوالَّ
 *   `20261215140000_wr_89_service_catalog.sql` ويقرأُ حمولتَها بلا افتراض (WR-89/WR-90).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/catalog
 * يُستخدم من: `tests/integration/service-catalog-db.test.ts`.
 * يُتوقع أن يستخدمه لاحقاً: مساراتُ «استكشف» والحجزِ في البوّابة.
 *
 * ## ما لا يفعله عن قصدٍ
 *   ــ **لا يحكمُ بدلَ القاعدة**: التحقّقُ المسبقُ (السماتُ والمعرّفاتُ) يُعطي رمزًا مفهومًا
 *      قبلَ النداء، والحكمُ النهائيُّ تحتَ القفلِ في القاعدة.
 *   ــ **لا يُترجِمُ رمزًا مجهولًا إلى رفض**: رمزٌ خارجَ القائمتَينِ عطبُ عقدٍ يُعلَنُ
 *      `STORE_ERROR`.
 */

import type {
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
} from "../../application/catalog/ports.ts";
import {
  BOOKING_ERROR_CODES,
  makeBookingWindow,
  normalizeIdempotencyKey,
} from "../../domain/booking/booking-lifecycle.ts";
import {
  attributeSpecError,
  CATALOG_ERROR_CODES,
  CODE_RE,
  type ExploreOffering,
  isOfferingStatus,
  normalizeProviderRef,
  type OfferingAttributes,
  type OfferingStatus,
  type ServiceOffering,
} from "../../domain/catalog/service-catalog.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import { readBookingPayload } from "../booking/postgres-booking-repository.ts";
import type { Sql } from "../db/client.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN_CODES: readonly string[] = [...CATALOG_ERROR_CODES, ...BOOKING_ERROR_CODES];

function failure(code: CatalogFailure["code"]): CatalogFailure {
  return { code };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function readNullableUuid(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && UUID_RE.test(value) ? value : undefined;
}

function readError(payload: Record<string, unknown>): CatalogFailure | null {
  if (payload.ok !== false) return null;
  const code = payload.error;
  if (typeof code === "string" && KNOWN_CODES.includes(code)) {
    return failure(code as CatalogFailure["code"]);
  }
  return failure("STORE_ERROR");
}

function readOffering(value: unknown): ServiceOffering | null {
  const p = asRecord(value);
  if (p === null) return null;
  const id = readString(p.id);
  const cityId = readString(p.city_id);
  const providerRef = readString(p.provider_ref);
  const kindCode = readString(p.kind_code);
  const attributes = asRecord(p.attributes);
  const resourceRef = readString(p.resource_ref);
  const createdAt = readDate(p.created_at);
  const updatedAt = readDate(p.updated_at);
  if (
    id === null ||
    cityId === null ||
    providerRef === null ||
    kindCode === null ||
    attributes === null ||
    !isOfferingStatus(p.status) ||
    resourceRef === null ||
    createdAt === null ||
    updatedAt === null
  ) {
    return null;
  }
  return {
    id,
    cityId,
    providerRef,
    kindCode,
    attributes: attributes as OfferingAttributes,
    status: p.status,
    resourceRef,
    createdAt,
    updatedAt,
  };
}

function readExplore(value: unknown): ExploreOffering | null {
  const p = asRecord(value);
  if (p === null) return null;
  const id = readString(p.id);
  const cityId = readString(p.city_id);
  const kindCode = readString(p.kind_code);
  const domainCode = readString(p.domain_code);
  const labelAr = readString(p.label_ar);
  const attributes = asRecord(p.attributes);
  const createdAt = readDate(p.created_at);
  if (
    id === null ||
    cityId === null ||
    kindCode === null ||
    domainCode === null ||
    labelAr === null ||
    attributes === null ||
    typeof p.bookable !== "boolean" ||
    createdAt === null ||
    "provider_ref" in p
  ) {
    return null;
  }
  return {
    id,
    cityId,
    kindCode,
    domainCode,
    labelAr,
    attributes: attributes as OfferingAttributes,
    bookable: p.bookable,
    createdAt,
  };
}

function readLinked(value: unknown): LinkedBooking | null {
  const p = asRecord(value);
  if (p === null) return null;
  const booking = readBookingPayload(p);
  const offeringId = readNullableUuid(p.offering_id);
  const rebookedFrom = readNullableUuid(p.rebooked_from);
  if (booking === null || offeringId === undefined || rebookedFrom === undefined) return null;
  return { booking, offeringId, rebookedFrom };
}

async function call(sql: Sql, run: (sql: Sql) => Promise<{ readonly result: unknown }[]>) {
  let rows: { readonly result: unknown }[];
  try {
    rows = await run(sql);
  } catch {
    return err(failure("STORE_ERROR"));
  }
  const payload = asRecord(rows[0]?.result);
  if (payload === null) return err(failure("STORE_ERROR"));
  const failed = readError(payload);
  if (failed !== null) return err(failed);
  return ok(payload);
}

type Row = { readonly result: unknown }[];

export function createPostgresCatalogRepository(sql: Sql): CatalogRepository {
  return {
    async upsertKind(
      input: UpsertServiceKindCommand,
    ): Promise<Result<{ readonly code: string }, CatalogFailure>> {
      if (!UUID_RE.test(input.cityId) || !CODE_RE.test(input.code)) {
        return err(failure("INVALID_REQUEST"));
      }
      const specError = attributeSpecError(input.attributeSpec);
      if (specError !== null) return err(failure(specError));
      const res = await call(
        sql,
        (q) => q<Row>`
          select upsert_service_kind(
            ${input.cityId}::uuid, ${input.code}, ${input.domainCode}, ${input.labelAr},
            ${sql.json(input.attributeSpec as never)}::jsonb, ${input.bookable}, ${input.isActive}
          ) as result`,
      );
      if (!res.ok) return res;
      const code = readString(res.value.code);
      return code === null ? err(failure("STORE_ERROR")) : ok({ code });
    },

    async createOffering(
      input: CreateOfferingCommand,
    ): Promise<Result<ServiceOffering, CatalogFailure>> {
      if (!UUID_RE.test(input.cityId)) return err(failure("INVALID_REQUEST"));
      const provider = normalizeProviderRef(input.providerRef);
      if (!provider.ok) return provider;
      const res = await call(
        sql,
        (q) => q<Row>`
          select create_service_offering(
            ${input.cityId}::uuid, ${provider.value}, ${input.kindCode},
            ${sql.json(input.attributes as never)}::jsonb
          ) as result`,
      );
      if (!res.ok) return res;
      const offering = readOffering(res.value.offering);
      return offering === null ? err(failure("STORE_ERROR")) : ok(offering);
    },

    async setOfferingStatus(
      offeringId: string,
      providerRef: string,
      to: OfferingStatus,
    ): Promise<Result<OfferingStatusOutcome, CatalogFailure>> {
      if (!UUID_RE.test(offeringId)) return err(failure("INVALID_REQUEST"));
      if (!isOfferingStatus(to)) return err(failure("ILLEGAL_OFFERING_TRANSITION"));
      const res = await call(
        sql,
        (q) => q<Row>`
          select set_service_offering_status(${offeringId}::uuid, ${providerRef}, ${to}) as result`,
      );
      if (!res.ok) return res;
      const offering = readOffering(res.value.offering);
      const changed = res.value.changed;
      if (offering === null || typeof changed !== "boolean") return err(failure("STORE_ERROR"));
      return ok({ offering, changed });
    },

    async addOfferingAvailability(
      input: OfferingWindowCommand,
    ): Promise<Result<{ readonly id: string }, CatalogFailure>> {
      if (!UUID_RE.test(input.offeringId)) return err(failure("INVALID_REQUEST"));
      const window = makeBookingWindow(input.startsAt, input.endsAt);
      if (!window.ok) return window;
      const res = await call(
        sql,
        (q) => q<Row>`
          select add_offering_availability(
            ${input.offeringId}::uuid, ${input.providerRef},
            ${window.value.startsAt.toISOString()}::timestamptz,
            ${window.value.endsAt.toISOString()}::timestamptz
          ) as result`,
      );
      if (!res.ok) return res;
      const id = readString(asRecord(res.value.window)?.id);
      return id === null ? err(failure("STORE_ERROR")) : ok({ id });
    },

    async bookOffering(
      input: BookOfferingCommand,
    ): Promise<Result<BookOfferingOutcome, CatalogFailure>> {
      if (!UUID_RE.test(input.offeringId)) return err(failure("INVALID_REQUEST"));
      const key = normalizeIdempotencyKey(input.idempotencyKey);
      if (!key.ok) return key;
      const window = makeBookingWindow(input.startsAt, input.endsAt);
      if (!window.ok) return window;
      const res = await call(
        sql,
        (q) => q<Row>`
          select book_offering(
            ${input.offeringId}::uuid,
            ${window.value.startsAt.toISOString()}::timestamptz,
            ${window.value.endsAt.toISOString()}::timestamptz,
            ${key.value}
          ) as result`,
      );
      if (!res.ok) return res;
      const linked = readLinked(res.value.booking);
      const created = res.value.created;
      if (linked === null || typeof created !== "boolean") return err(failure("STORE_ERROR"));
      return ok({ linked, created });
    },

    async rescheduleBooking(
      input: RescheduleBookingCommand,
    ): Promise<Result<RescheduleOutcome, CatalogFailure>> {
      if (!UUID_RE.test(input.bookingId)) return err(failure("INVALID_REQUEST"));
      const key = normalizeIdempotencyKey(input.idempotencyKey);
      if (!key.ok) return key;
      const window = makeBookingWindow(input.startsAt, input.endsAt);
      if (!window.ok) return window;
      const res = await call(
        sql,
        (q) => q<Row>`
          select reschedule_booking(
            ${input.bookingId}::uuid,
            ${window.value.startsAt.toISOString()}::timestamptz,
            ${window.value.endsAt.toISOString()}::timestamptz,
            ${key.value}
          ) as result`,
      );
      if (!res.ok) return res;
      const linked = readLinked(res.value.booking);
      const created = res.value.created;
      if (linked === null || typeof created !== "boolean") return err(failure("STORE_ERROR"));
      let previous = null;
      if (created) {
        previous = readBookingPayload(res.value.previous);
        if (previous === null) return err(failure("STORE_ERROR"));
      }
      return ok({ linked, created, previous });
    },

    async searchOfferings(
      query: SearchOfferingsQuery,
    ): Promise<Result<readonly ExploreOffering[], CatalogFailure>> {
      if (
        !UUID_RE.test(query.cityId) ||
        !Number.isInteger(query.limit) ||
        query.limit < 1 ||
        query.limit > 100 ||
        (query.afterId !== undefined && !UUID_RE.test(query.afterId))
      ) {
        return err(failure("INVALID_REQUEST"));
      }
      const afterId = query.afterId ?? null;
      const res = await call(
        sql,
        (q) => q<Row>`
          select search_service_offerings(
            ${query.cityId}::uuid, ${query.domainCode ?? null}, ${query.kindCode ?? null},
            ${afterId}::uuid, ${query.limit}
          ) as result`,
      );
      if (!res.ok) return res;
      const items = res.value.items;
      if (!Array.isArray(items)) return err(failure("STORE_ERROR"));
      const out: ExploreOffering[] = [];
      for (const item of items) {
        const parsed = readExplore(item);
        if (parsed === null) return err(failure("STORE_ERROR"));
        out.push(parsed);
      }
      return ok(out);
    },
  };
}
