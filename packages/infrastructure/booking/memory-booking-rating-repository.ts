/**
 * الغرض: البديلُ المرجعيُّ لتقييمِ الحجزِ في الذاكرة (البند `WR-90` · الشريحة 2).
 *   يقرأُ الحجزَ من منفذِ الحجزِ نفسِه، ونافذةُ التعديلِ مُمرَّرةٌ دالّةً تُحاكي
 *   الإعدادَ المركزيَّ (`booking_rating_edit_window_hours`)، والساعةُ قابلةٌ للحقن.
 * الحالة: منفّذ فعلياً — للاختباراتِ وعقدِ التكافؤ، لا للإنتاج.
 * ينتمي إلى: packages/infrastructure/booking
 * يُستخدم من: `tests/unit/booking-rating.test.ts` و`tests/support/booking-rating-contract.ts`.
 */

import type { BookingRepository } from "../../application/booking/ports.ts";
import type {
  BookingRatingOutcome,
  BookingRatingRepository,
  ModerateBookingRatingCommand,
  RateBookingCommand,
} from "../../application/booking/rating-ports.ts";
import type { BookingFailure } from "../../domain/booking/booking-lifecycle.ts";
import {
  type BookingRating,
  isRatingEditable,
  normalizeRatingInput,
  ratingEditClosesAt,
} from "../../domain/booking/booking-rating.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";

export interface MemoryRatingAuditEntry {
  readonly ratingId: string;
  readonly action: "created" | "edited" | "admin_hidden" | "admin_restored";
  readonly actorRef: string;
  readonly reasonCode: string | null;
}

export interface MemoryBookingRatingOptions {
  readonly bookings: BookingRepository;
  /** يُحاكي `booking_rating_edit_window_hours` للمدينة. */
  readonly windowHours: (cityId: string) => number;
  readonly adminReasons: readonly string[];
  readonly now?: () => Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(code: BookingFailure["code"]): BookingFailure {
  return { code };
}

export function createMemoryBookingRatingRepository(
  options: MemoryBookingRatingOptions,
): BookingRatingRepository & { readonly audit: () => readonly MemoryRatingAuditEntry[] } {
  const now = options.now ?? (() => new Date());
  const ratings = new Map<string, BookingRating>();
  const audit: MemoryRatingAuditEntry[] = [];

  return {
    audit: () => [...audit],

    async rate(input: RateBookingCommand): Promise<Result<BookingRatingOutcome, BookingFailure>> {
      if (!UUID_RE.test(input.bookingId)) return err(failure("INVALID_REQUEST"));
      const normalized = normalizeRatingInput(input);
      if (!normalized.ok) return normalized;
      const found = await options.bookings.findById(input.bookingId);
      if (!found.ok) return found;
      if (found.value === null) return err(failure("BOOKING_NOT_FOUND"));
      const closes = ratingEditClosesAt(found.value, options.windowHours(found.value.cityId));
      if (!closes.ok) return closes;
      const at = now();
      if (!isRatingEditable(closes.value, at)) return err(failure("RATING_WINDOW_CLOSED"));

      const existing = ratings.get(input.bookingId);
      if (existing === undefined) {
        const rating: BookingRating = {
          id: crypto.randomUUID(),
          bookingId: input.bookingId,
          cityId: found.value.cityId,
          raterRef: normalized.value.raterRef,
          score: normalized.value.score,
          comment: normalized.value.comment,
          hidden: false,
          editCount: 0,
          createdAt: at,
          updatedAt: at,
          editClosesAt: closes.value,
        };
        ratings.set(input.bookingId, rating);
        audit.push({
          ratingId: rating.id,
          action: "created",
          actorRef: rating.raterRef,
          reasonCode: null,
        });
        return ok({ rating, created: true, changed: true });
      }
      if (existing.raterRef !== normalized.value.raterRef) {
        return err(failure("RATING_RATER_MISMATCH"));
      }
      if (
        existing.score === normalized.value.score &&
        existing.comment === normalized.value.comment
      ) {
        return ok({ rating: existing, created: false, changed: false });
      }
      const rating: BookingRating = {
        ...existing,
        score: normalized.value.score,
        comment: normalized.value.comment,
        editCount: existing.editCount + 1,
        updatedAt: at,
      };
      ratings.set(input.bookingId, rating);
      audit.push({
        ratingId: rating.id,
        action: "edited",
        actorRef: rating.raterRef,
        reasonCode: null,
      });
      return ok({ rating, created: false, changed: true });
    },

    async moderate(
      input: ModerateBookingRatingCommand,
    ): Promise<Result<BookingRatingOutcome, BookingFailure>> {
      if (!UUID_RE.test(input.bookingId)) return err(failure("INVALID_REQUEST"));
      const adminRef = input.adminRef.trim();
      if (adminRef.length === 0 || adminRef.length > 200) return err(failure("INVALID_REQUEST"));
      if (!options.adminReasons.includes(input.reasonCode)) {
        return err(failure("INVALID_ADMIN_REASON"));
      }
      const found = await options.bookings.findById(input.bookingId);
      if (!found.ok) return found;
      if (found.value === null) return err(failure("BOOKING_NOT_FOUND"));
      const existing = ratings.get(input.bookingId);
      if (existing === undefined) return err(failure("RATING_NOT_FOUND"));
      if (existing.hidden === input.hidden) {
        return ok({ rating: existing, created: false, changed: false });
      }
      const rating: BookingRating = { ...existing, hidden: input.hidden, updatedAt: now() };
      ratings.set(input.bookingId, rating);
      audit.push({
        ratingId: rating.id,
        action: input.hidden ? "admin_hidden" : "admin_restored",
        actorRef: adminRef,
        reasonCode: input.reasonCode,
      });
      return ok({ rating, created: false, changed: true });
    },

    async findByBooking(bookingId: string): Promise<Result<BookingRating | null, BookingFailure>> {
      if (!UUID_RE.test(bookingId)) return err(failure("INVALID_REQUEST"));
      const found = await options.bookings.findById(bookingId);
      if (!found.ok) return found;
      if (found.value === null) return err(failure("BOOKING_NOT_FOUND"));
      return ok(ratings.get(bookingId) ?? null);
    },
  };
}
