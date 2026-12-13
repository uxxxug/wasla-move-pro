/**
 * الغرض: محوّلُ منفذِ الحجزِ على PostgreSQL — أربعُ دالّاتٍ ذرّيّةٍ (`create_booking`
 *   · `transition_booking` · `add_booking_availability` · `find_booking`) وقراءةُ
 *   حمولتِها بلا افتراضٍ (البند `WR-90` · `ADR 0342`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/booking
 * يُستخدم من: `tests/integration/booking-concurrency-db.test.ts` عبرَ عقدِ التكافؤ.
 * ملاحظات مستقبلية: لا يُنقَلُ حكمُ التداخلِ إلى TypeScriptِ؛ القيدُ في القاعدةِ
 *   وحدَه، وهذا الملفُّ يُترجِمُ حمولةً ولا يُعيدُ حسابَ نافذة.
 *
 * ## ما لا يفعله عن قصدٍ
 *   ــ **لا يحسبُ تداخلاً**: `BOOKING_OVERLAP` رمزٌ تُعيدُه القاعدةُ بعدَ أن رفضَ
 *      قيدُ `EXCLUDE` الإدراجَ تحتَ التزامن.
 *   ــ **لا يُترجِمُ رمزاً مجهولاً إلى رفض**: رمزٌ لا نعرفُه عطبُ عقدٍ يُعلَنُ
 *      `STORE_ERROR` ولا يُسكَتُ عنه.
 *   ــ **لا يقرأُ صفّاً بلا تحقُّقٍ من شكلِه**: حقلٌ ناقصٌ أو تاريخٌ غيرُ صالحٍ
 *      عطبُ عقدٍ لا حجزٌ بقيمةٍ افتراضيّة.
 */

import type {
  AddAvailabilityCommand,
  BookingRepository,
  CreateBookingCommand,
  CreateBookingOutcome,
  TransitionBookingOutcome,
} from "../../application/booking/ports.ts";
import type {
  AvailabilityWindow,
  Booking,
  BookingErrorCode,
  BookingFailure,
  BookingStatus,
} from "../../domain/booking/booking-lifecycle.ts";
import {
  BOOKING_ERROR_CODES,
  isBookingStatus,
  makeBookingWindow,
  normalizeIdempotencyKey,
  normalizeResourceRef,
} from "../../domain/booking/booking-lifecycle.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { Sql } from "../db/client.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(code: BookingErrorCode): BookingFailure {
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

/**
 * يقرأُ حمولةَ `booking_record_json` بلا افتراض؛ مُصدَّرٌ لأنَّ `book_offering`
 * و`reschedule_booking` (WR-89) تُعيدانِ الشكلَ نفسَه.
 */
export function readBookingPayload(value: unknown): Booking | null {
  const payload = asRecord(value);
  if (payload === null) return null;
  const id = readString(payload.id);
  const cityId = readString(payload.city_id);
  const resourceRef = readString(payload.resource_ref);
  const status = payload.status;
  const idempotencyKey = readString(payload.idempotency_key);
  const startsAt = readDate(payload.starts_at);
  const endsAt = readDate(payload.ends_at);
  const createdAt = readDate(payload.created_at);
  const updatedAt = readDate(payload.updated_at);
  const completedAt = payload.completed_at === null ? null : readDate(payload.completed_at);
  if (
    id === null ||
    cityId === null ||
    resourceRef === null ||
    !isBookingStatus(status) ||
    idempotencyKey === null ||
    startsAt === null ||
    endsAt === null ||
    createdAt === null ||
    updatedAt === null ||
    (status === "completed") !== (completedAt !== null)
  ) {
    return null;
  }
  const window = makeBookingWindow(startsAt, endsAt);
  if (!window.ok) return null;
  return {
    id,
    cityId,
    resourceRef,
    window: window.value,
    status,
    idempotencyKey,
    createdAt,
    updatedAt,
    completedAt,
  };
}

function readAvailability(value: unknown): AvailabilityWindow | null {
  const payload = asRecord(value);
  if (payload === null) return null;
  const id = readString(payload.id);
  const cityId = readString(payload.city_id);
  const resourceRef = readString(payload.resource_ref);
  const startsAt = readDate(payload.starts_at);
  const endsAt = readDate(payload.ends_at);
  const createdAt = readDate(payload.created_at);
  if (
    id === null ||
    cityId === null ||
    resourceRef === null ||
    startsAt === null ||
    endsAt === null ||
    createdAt === null
  ) {
    return null;
  }
  const window = makeBookingWindow(startsAt, endsAt);
  if (!window.ok) return null;
  return { id, cityId, resourceRef, window: window.value, createdAt };
}

function readError(payload: Record<string, unknown>): BookingFailure | null {
  if (payload.ok !== false) return null;
  const code = payload.error;
  if (typeof code === "string" && (BOOKING_ERROR_CODES as readonly string[]).includes(code)) {
    return failure(code as BookingErrorCode);
  }
  return failure("STORE_ERROR");
}

function readRow(result: unknown): Record<string, unknown> | null {
  return asRecord(result);
}

export function createPostgresBookingRepository(sql: Sql): BookingRepository {
  return {
    async addAvailability(
      input: AddAvailabilityCommand,
    ): Promise<Result<AvailabilityWindow, BookingFailure>> {
      if (!UUID_RE.test(input.cityId)) return err(failure("INVALID_REQUEST"));
      const resource = normalizeResourceRef(input.resourceRef);
      if (!resource.ok) return resource;
      const window = makeBookingWindow(input.startsAt, input.endsAt);
      if (!window.ok) return window;

      let rows: { readonly result: unknown }[];
      try {
        rows = await sql<{ readonly result: unknown }[]>`
          select add_booking_availability(
            ${input.cityId}::uuid,
            ${resource.value},
            ${window.value.startsAt.toISOString()}::timestamptz,
            ${window.value.endsAt.toISOString()}::timestamptz
          ) as result`;
      } catch {
        return err(failure("STORE_ERROR"));
      }

      const payload = readRow(rows[0]?.result);
      if (payload === null) return err(failure("STORE_ERROR"));
      const failed = readError(payload);
      if (failed !== null) return err(failed);
      const record = readAvailability(payload.window);
      if (record === null) return err(failure("STORE_ERROR"));
      return ok(record);
    },

    async create(
      input: CreateBookingCommand,
    ): Promise<Result<CreateBookingOutcome, BookingFailure>> {
      if (!UUID_RE.test(input.cityId)) return err(failure("INVALID_REQUEST"));
      const resource = normalizeResourceRef(input.resourceRef);
      if (!resource.ok) return resource;
      const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
      if (!idempotencyKey.ok) return idempotencyKey;
      const window = makeBookingWindow(input.startsAt, input.endsAt);
      if (!window.ok) return window;

      let rows: { readonly result: unknown }[];
      try {
        rows = await sql<{ readonly result: unknown }[]>`
          select create_booking(
            ${input.cityId}::uuid,
            ${resource.value},
            ${window.value.startsAt.toISOString()}::timestamptz,
            ${window.value.endsAt.toISOString()}::timestamptz,
            ${idempotencyKey.value}
          ) as result`;
      } catch {
        return err(failure("STORE_ERROR"));
      }

      const payload = readRow(rows[0]?.result);
      if (payload === null) return err(failure("STORE_ERROR"));
      const failed = readError(payload);
      if (failed !== null) return err(failed);
      if (payload.created !== true && payload.created !== false) {
        return err(failure("STORE_ERROR"));
      }
      const booking = readBookingPayload(payload.booking);
      if (booking === null) return err(failure("STORE_ERROR"));
      return ok({ booking, created: payload.created });
    },

    async transition(
      bookingId: string,
      to: BookingStatus,
    ): Promise<Result<TransitionBookingOutcome, BookingFailure>> {
      if (!UUID_RE.test(bookingId)) return err(failure("INVALID_REQUEST"));
      if (!isBookingStatus(to) || to === "requested") return err(failure("ILLEGAL_TRANSITION"));

      let rows: { readonly result: unknown }[];
      try {
        rows = await sql<{ readonly result: unknown }[]>`
          select transition_booking(${bookingId}::uuid, ${to}) as result`;
      } catch {
        return err(failure("STORE_ERROR"));
      }

      const payload = readRow(rows[0]?.result);
      if (payload === null) return err(failure("STORE_ERROR"));
      const failed = readError(payload);
      if (failed !== null) return err(failed);
      if (payload.changed !== true && payload.changed !== false) {
        return err(failure("STORE_ERROR"));
      }
      const booking = readBookingPayload(payload.booking);
      if (booking === null) return err(failure("STORE_ERROR"));
      return ok({ booking, changed: payload.changed });
    },

    async findById(bookingId: string): Promise<Result<Booking | null, BookingFailure>> {
      if (!UUID_RE.test(bookingId)) return err(failure("INVALID_REQUEST"));

      let rows: { readonly result: unknown }[];
      try {
        rows = await sql<{ readonly result: unknown }[]>`
          select find_booking(${bookingId}::uuid) as result`;
      } catch {
        return err(failure("STORE_ERROR"));
      }

      const payload = readRow(rows[0]?.result);
      if (payload === null) return err(failure("STORE_ERROR"));
      const failed = readError(payload);
      if (failed !== null) return err(failed);
      if (payload.booking === null) return ok(null);
      const booking = readBookingPayload(payload.booking);
      if (booking === null) return err(failure("STORE_ERROR"));
      return ok(booking);
    },
  };
}
