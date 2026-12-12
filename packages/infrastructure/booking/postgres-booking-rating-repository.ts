/**
 * الغرض: تقييمُ الحجزِ على PostgreSQL (البند `WR-90` · الشريحة 2). الحكمُ كلُّه في
 *   الدوالِّ `rate_booking` و`moderate_booking_rating` و`find_booking_rating` تحتَ
 *   قفلِ صفِّ الحجز، والنافذةُ تُقرأُ من `platform_settings` بـ`get_setting_number`
 *   فلا رقمَ هنا. والتطبيقُ يُطبِّعُ المدخلَ ليُعطيَ رمزَ رفضٍ مفهومًا قبلَ النداء.
 * الحالة: منفّذ فعلياً — يُثبِتُه عقدُ التكافؤِ على قاعدةٍ حقيقيّة.
 * ينتمي إلى: packages/infrastructure/booking
 * يُستخدم من: `tests/integration/booking-rating-db.test.ts`.
 */

import type {
  BookingRatingOutcome,
  BookingRatingRepository,
  ModerateBookingRatingCommand,
  RateBookingCommand,
} from "../../application/booking/rating-ports.ts";
import type { BookingErrorCode, BookingFailure } from "../../domain/booking/booking-lifecycle.ts";
import { BOOKING_ERROR_CODES } from "../../domain/booking/booking-lifecycle.ts";
import { type BookingRating, normalizeRatingInput } from "../../domain/booking/booking-rating.ts";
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

function readRating(value: unknown): BookingRating | null {
  const row = asRecord(value);
  if (row === null) return null;
  const id = readString(row.id);
  const bookingId = readString(row.booking_id);
  const cityId = readString(row.city_id);
  const raterRef = readString(row.rater_ref);
  const createdAt = readDate(row.created_at);
  const updatedAt = readDate(row.updated_at);
  const editClosesAt = readDate(row.edit_closes_at);
  const comment = row.comment === null ? null : readString(row.comment);
  if (
    id === null ||
    bookingId === null ||
    cityId === null ||
    raterRef === null ||
    createdAt === null ||
    updatedAt === null ||
    editClosesAt === null ||
    (row.comment !== null && comment === null) ||
    typeof row.score !== "number" ||
    typeof row.hidden !== "boolean" ||
    typeof row.edit_count !== "number"
  ) {
    return null;
  }
  return {
    id,
    bookingId,
    cityId,
    raterRef,
    score: row.score,
    comment,
    hidden: row.hidden,
    editCount: row.edit_count,
    createdAt,
    updatedAt,
    editClosesAt,
  };
}

function readError(payload: Record<string, unknown>): BookingFailure | null {
  if (payload.ok !== false) return null;
  const code = payload.error;
  if (typeof code === "string" && (BOOKING_ERROR_CODES as readonly string[]).includes(code)) {
    return failure(code as BookingErrorCode);
  }
  return failure("STORE_ERROR");
}

function readOutcome(result: unknown): Result<BookingRatingOutcome, BookingFailure> {
  const payload = asRecord(result);
  if (payload === null) return err(failure("STORE_ERROR"));
  const failed = readError(payload);
  if (failed !== null) return err(failed);
  if (typeof payload.created !== "boolean" || typeof payload.changed !== "boolean") {
    return err(failure("STORE_ERROR"));
  }
  const rating = readRating(payload.rating);
  if (rating === null) return err(failure("STORE_ERROR"));
  return ok({ rating, created: payload.created, changed: payload.changed });
}

async function call(
  run: () => Promise<readonly { readonly result: unknown }[]>,
): Promise<Result<unknown, BookingFailure>> {
  try {
    const rows = await run();
    return ok(rows[0]?.result);
  } catch {
    return err(failure("STORE_ERROR"));
  }
}

export function createPostgresBookingRatingRepository(sql: Sql): BookingRatingRepository {
  return {
    async rate(input: RateBookingCommand): Promise<Result<BookingRatingOutcome, BookingFailure>> {
      if (!UUID_RE.test(input.bookingId)) return err(failure("INVALID_REQUEST"));
      const normalized = normalizeRatingInput(input);
      if (!normalized.ok) return normalized;
      const result = await call(
        () => sql<{ readonly result: unknown }[]>`
          select rate_booking(
            ${input.bookingId}::uuid,
            ${normalized.value.raterRef},
            ${normalized.value.score}::integer,
            ${normalized.value.comment}
          ) as result`,
      );
      return result.ok ? readOutcome(result.value) : result;
    },

    async moderate(
      input: ModerateBookingRatingCommand,
    ): Promise<Result<BookingRatingOutcome, BookingFailure>> {
      if (!UUID_RE.test(input.bookingId)) return err(failure("INVALID_REQUEST"));
      const result = await call(
        () => sql<{ readonly result: unknown }[]>`
          select moderate_booking_rating(
            ${input.bookingId}::uuid,
            ${input.adminRef},
            ${input.reasonCode},
            ${input.hidden}
          ) as result`,
      );
      return result.ok ? readOutcome(result.value) : result;
    },

    async findByBooking(bookingId: string): Promise<Result<BookingRating | null, BookingFailure>> {
      if (!UUID_RE.test(bookingId)) return err(failure("INVALID_REQUEST"));
      const result = await call(
        () => sql<{ readonly result: unknown }[]>`
          select find_booking_rating(${bookingId}::uuid) as result`,
      );
      if (!result.ok) return result;
      const payload = asRecord(result.value);
      if (payload === null) return err(failure("STORE_ERROR"));
      const failed = readError(payload);
      if (failed !== null) return err(failed);
      if (payload.rating === null) return ok(null);
      const rating = readRating(payload.rating);
      return rating === null ? err(failure("STORE_ERROR")) : ok(rating);
    },
  };
}
