/**
 * الغرض: البديلُ المرجعيُّ في الذاكرةِ لمنفذِ الحجزِ — سلوكٌ مطابقٌ لعقدِ
 *   PostgreSQL في التوفّرِ والتداخلِ ولا-التكرارِ وآلةِ الحالةِ (البند `WR-90`).
 * الحالة: منفَّذ فعلياً — بديلُ اختبارٍ لا يُركَّبُ في الإنتاج.
 * ينتمي إلى: packages/infrastructure/booking
 * يُستخدم من: `tests/unit/booking-application.test.ts` عبرَ عقدِ التكافؤِ المشترك.
 * ملاحظات مستقبلية: هذا البديلُ **يثبتُ افتراضاتِ العقدِ لا سلوكَ المحرِّك**؛
 *   ادّعاءُ منعِ التزامنِ لا يُقاسُ فيه بل في `tests/integration/booking-concurrency-db.test.ts`
 *   على PostgreSQL حقيقيٍّ (`scripts/lib/skip-registry.ts`).
 *
 * ## لماذا يُكرِّرُ الحكمَ ولا يستدعي القاعدة
 *   الغرضُ منهُ أن يُشغَّلَ العقدُ نفسُه بلا قاعدةٍ، فيكشفَ اختلافَ دلالةٍ في
 *   التطبيقِ قبلَ أن يُنسبَ إلى المحرِّك. ولذا يستعملُ دوالَّ النطاقِ نفسَها
 *   (`makeBookingWindow` · `windowsOverlap` · `canTransition`) فلا يصيرَ مصدرَ
 *   حقيقةٍ ثانياً لقاعدةٍ واحدة.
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
  BookingFailure,
  BookingStatus,
} from "../../domain/booking/booking-lifecycle.ts";
import {
  canTransition,
  makeBookingWindow,
  normalizeIdempotencyKey,
  normalizeResourceRef,
  windowsOverlap,
} from "../../domain/booking/booking-lifecycle.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(code: BookingFailure["code"]): BookingFailure {
  return { code };
}

function samePayload(existing: Booking, input: CreateBookingCommand, resource: string): boolean {
  return (
    existing.cityId === input.cityId &&
    existing.resourceRef === resource &&
    existing.window.startsAt.getTime() === input.startsAt.getTime() &&
    existing.window.endsAt.getTime() === input.endsAt.getTime()
  );
}

/** WR-97: مهلةُ الطلبِ المعلَّقِ بدايةُ وقتِه (`hold_expires_at = starts_at` في القاعدة). */
function holdLapsed(booking: Booking, at: Date): boolean {
  return booking.status === "requested" && booking.window.startsAt.getTime() <= at.getTime();
}

export function createMemoryBookingRepository(
  now: () => Date = () => new Date(),
): BookingRepository {
  const bookings = new Map<string, Booking>();
  const availability: AvailabilityWindow[] = [];

  return {
    async addAvailability(
      input: AddAvailabilityCommand,
    ): Promise<Result<AvailabilityWindow, BookingFailure>> {
      if (!UUID_RE.test(input.cityId)) return err(failure("INVALID_REQUEST"));
      const resource = normalizeResourceRef(input.resourceRef);
      if (!resource.ok) return resource;
      const window = makeBookingWindow(input.startsAt, input.endsAt);
      if (!window.ok) return window;

      const record: AvailabilityWindow = {
        id: crypto.randomUUID(),
        cityId: input.cityId,
        resourceRef: resource.value,
        window: window.value,
        createdAt: now(),
      };
      availability.push(record);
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

      for (const booking of bookings.values()) {
        if (booking.idempotencyKey !== idempotencyKey.value) continue;
        if (!samePayload(booking, input, resource.value)) {
          return err(failure("IDEMPOTENCY_CONFLICT"));
        }
        return ok({ booking, created: false });
      }

      const covered = availability.some(
        (candidate) =>
          candidate.cityId === input.cityId &&
          candidate.resourceRef === resource.value &&
          candidate.window.startsAt.getTime() <= window.value.startsAt.getTime() &&
          candidate.window.endsAt.getTime() >= window.value.endsAt.getTime(),
      );
      if (!covered) return err(failure("OUTSIDE_AVAILABILITY"));

      // WR-97: طلبٌ معلَّقٌ بلغت بدايةُ وقتِه يُختَمُ `expired` قبلَ فحصِ التداخل — كالمُشغِّلِ
      // `bookings_set_hold_and_expire_lapsed` في القاعدة، فلا يحجبُ طلبٌ ميّتٌ حجزًا جديدًا.
      for (const candidate of bookings.values()) {
        if (
          candidate.cityId === input.cityId &&
          candidate.resourceRef === resource.value &&
          holdLapsed(candidate, now())
        ) {
          bookings.set(candidate.id, { ...candidate, status: "expired", updatedAt: now() });
        }
      }

      const overlaps = [...bookings.values()].some(
        (candidate) =>
          candidate.cityId === input.cityId &&
          candidate.resourceRef === resource.value &&
          (candidate.status === "requested" || candidate.status === "confirmed") &&
          windowsOverlap(candidate.window, window.value),
      );
      if (overlaps) return err(failure("BOOKING_OVERLAP"));

      const createdAt = now();
      const booking: Booking = {
        id: crypto.randomUUID(),
        cityId: input.cityId,
        resourceRef: resource.value,
        window: window.value,
        status: "requested",
        idempotencyKey: idempotencyKey.value,
        createdAt,
        updatedAt: createdAt,
        completedAt: null,
      };
      bookings.set(booking.id, booking);
      return ok({ booking, created: true });
    },

    async transition(
      bookingId: string,
      to: BookingStatus,
    ): Promise<Result<TransitionBookingOutcome, BookingFailure>> {
      const booking = bookings.get(bookingId);
      if (booking === undefined) return err(failure("BOOKING_NOT_FOUND"));
      // WR-97: ترتيبُ الأحكامِ كـ`transition_booking` في القاعدة — المنتهي ثمَّ المنقضي ثمَّ التكرار.
      if (booking.status === "expired") return err(failure("HOLD_EXPIRED"));
      if (holdLapsed(booking, now())) {
        bookings.set(bookingId, { ...booking, status: "expired", updatedAt: now() });
        return err(failure("HOLD_EXPIRED"));
      }
      if (booking.status === to) return ok({ booking, changed: false });
      if (!canTransition(booking.status, to)) return err(failure("ILLEGAL_TRANSITION"));

      const at = now();
      const updated: Booking = {
        ...booking,
        status: to,
        updatedAt: at,
        completedAt: to === "completed" ? at : booking.completedAt,
      };
      bookings.set(bookingId, updated);
      return ok({ booking: updated, changed: true });
    },

    async findById(bookingId: string): Promise<Result<Booking | null, BookingFailure>> {
      return ok(bookings.get(bookingId) ?? null);
    },
  };
}
