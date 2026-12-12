/**
 * الغرض: عقدُ تكافؤِ تقييمِ الحجزِ بينَ PostgreSQL والبديلِ في الذاكرة
 *   (البند `WR-90` · الشريحة 2 · `DEC-26`): لا تقييمَ قبلَ الإكمال، وتعديلٌ داخلَ
 *   النافذةِ المركزيّةِ فقط، ولا كتابةَ فوقَ تقييمِ غيرِك، وتدخّلُ المشرفِ بعدَ
 *   النافذةِ إخفاءً وإظهارًا بسببٍ قياسيٍّ وحدَه.
 * الحالة: منفّذ فعلياً — يُشغَّلُ في `tests/unit/booking-rating.test.ts` و
 *   `tests/integration/booking-rating-db.test.ts`.
 * ينتمي إلى: tests/support
 */

import { describe, expect, it } from "bun:test";
import type { BookingRepository } from "../../packages/application/booking/ports.ts";
import type { BookingRatingRepository } from "../../packages/application/booking/rating-ports.ts";
import type { BookingFailure } from "../../packages/domain/booking/booking-lifecycle.ts";
import type { Result } from "../../packages/shared/result/index.ts";

const HOUR_MS = 3_600_000;
const DAY_START = Date.UTC(2026, 11, 20, 8, 0, 0);
const at = (hours: number): Date => new Date(DAY_START + hours * HOUR_MS);

function expectOk<T>(result: Result<T, BookingFailure>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}`);
  return result.value;
}

function expectCode(result: Result<unknown, BookingFailure>, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code as string).toBe(code);
}

export interface BookingRatingContractOptions {
  readonly name: string;
  readonly make: () => { bookings: BookingRepository; ratings: BookingRatingRepository };
  readonly cityId: string | (() => string);
  /** النافذةُ المضبوطةُ مركزيًّا للمدينة (بالساعات). */
  readonly windowHours: number;
  /** يُمضي `hours` ساعةً على إكمالِ الحجز (ساعةٌ محقونةٌ أو تعديلُ `completed_at`). */
  readonly elapse: (bookingId: string, hours: number) => Promise<void>;
  /** سببٌ قياسيٌّ موجودٌ في القائمة. */
  readonly validReason: string;
}

export function defineBookingRatingContract(options: BookingRatingContractOptions): void {
  const cityId = (): string =>
    typeof options.cityId === "function" ? options.cityId() : options.cityId;

  async function bookingIn(
    bookings: BookingRepository,
    path: readonly ("confirmed" | "rejected" | "cancelled" | "completed")[],
  ): Promise<string> {
    const ref = `rate-${crypto.randomUUID()}`;
    expectOk(
      await bookings.addAvailability({
        cityId: cityId(),
        resourceRef: ref,
        startsAt: at(8),
        endsAt: at(18),
      }),
    );
    const created = expectOk(
      await bookings.create({
        cityId: cityId(),
        resourceRef: ref,
        startsAt: at(9),
        endsAt: at(10),
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    for (const step of path) expectOk(await bookings.transition(created.booking.id, step));
    return created.booking.id;
  }

  describe(options.name, () => {
    it("لا تقييمَ قبلَ الإكمال: معلَّقٌ ومؤكَّدٌ ومرفوضٌ وملغىً ⇒ BOOKING_NOT_COMPLETED", async () => {
      const { bookings, ratings } = options.make();
      for (const path of [[], ["confirmed"], ["rejected"], ["confirmed", "cancelled"]] as const) {
        const id = await bookingIn(bookings, path);
        expectCode(
          await ratings.rate({ bookingId: id, raterRef: "u1", score: 5 }),
          "BOOKING_NOT_COMPLETED",
        );
        expect(expectOk(await ratings.findByBooking(id))).toBeNull();
      }
      expectCode(
        await ratings.rate({ bookingId: crypto.randomUUID(), raterRef: "u1", score: 5 }),
        "BOOKING_NOT_FOUND",
      );
    });

    it("مدخلٌ غيرُ صالحٍ ⇒ INVALID_RATING بلا كتابة", async () => {
      const { bookings, ratings } = options.make();
      const id = await bookingIn(bookings, ["confirmed", "completed"]);
      for (const bad of [
        { raterRef: "u1", score: 0 },
        { raterRef: "u1", score: 6 },
        { raterRef: "u1", score: 2.5 },
        { raterRef: "   ", score: 4 },
        { raterRef: "u1", score: 4, comment: "x".repeat(1001) },
      ]) {
        expectCode(await ratings.rate({ bookingId: id, ...bad }), "INVALID_RATING");
      }
      expect(expectOk(await ratings.findByBooking(id))).toBeNull();
    });

    it("بعدَ الإكمالِ: إنشاءٌ ثمّ إعادةٌ مطابقةٌ بلا تغيير ثمّ تعديلٌ؛ ومقيِّمٌ آخرُ مرفوض", async () => {
      const { bookings, ratings } = options.make();
      const id = await bookingIn(bookings, ["confirmed", "completed"]);
      const booking = expectOk(await bookings.findById(id));
      const first = expectOk(
        await ratings.rate({ bookingId: id, raterRef: "u1", score: 4, comment: " جيد " }),
      );
      expect(first).toMatchObject({ created: true, changed: true });
      expect(first.rating.comment).toBe("جيد");
      expect(first.rating.editClosesAt.getTime()).toBe(
        (booking?.completedAt?.getTime() ?? 0) + options.windowHours * HOUR_MS,
      );

      const same = expectOk(
        await ratings.rate({ bookingId: id, raterRef: "u1", score: 4, comment: "جيد" }),
      );
      expect(same).toMatchObject({ created: false, changed: false });
      expect(same.rating.editCount).toBe(0);

      const edited = expectOk(await ratings.rate({ bookingId: id, raterRef: "u1", score: 2 }));
      expect(edited).toMatchObject({ created: false, changed: true });
      expect(edited.rating.score).toBe(2);
      expect(edited.rating.comment).toBeNull();
      expect(edited.rating.editCount).toBe(1);
      expect(edited.rating.id).toBe(first.rating.id);

      expectCode(
        await ratings.rate({ bookingId: id, raterRef: "u2", score: 1 }),
        "RATING_RATER_MISMATCH",
      );
      expect(expectOk(await ratings.findByBooking(id))?.score).toBe(2);
    });

    it("بعدَ النافذةِ: الطرفُ مرفوضٌ إنشاءً وتعديلًا، والمشرفُ يُخفي ويُظهِرُ بسببٍ قياسيٍّ وحدَه", async () => {
      const { bookings, ratings } = options.make();
      const rated = await bookingIn(bookings, ["confirmed", "completed"]);
      const unrated = await bookingIn(bookings, ["confirmed", "completed"]);
      expectOk(await ratings.rate({ bookingId: rated, raterRef: "u1", score: 1 }));

      await options.elapse(rated, options.windowHours);
      await options.elapse(unrated, options.windowHours);
      expectCode(
        await ratings.rate({ bookingId: rated, raterRef: "u1", score: 5 }),
        "RATING_WINDOW_CLOSED",
      );
      expectCode(
        await ratings.rate({ bookingId: unrated, raterRef: "u1", score: 5 }),
        "RATING_WINDOW_CLOSED",
      );

      expectCode(
        await ratings.moderate({
          bookingId: rated,
          adminRef: "a1",
          reasonCode: "because",
          hidden: true,
        }),
        "INVALID_ADMIN_REASON",
      );
      expectCode(
        await ratings.moderate({
          bookingId: unrated,
          adminRef: "a1",
          reasonCode: options.validReason,
          hidden: true,
        }),
        "RATING_NOT_FOUND",
      );
      const hidden = expectOk(
        await ratings.moderate({
          bookingId: rated,
          adminRef: "a1",
          reasonCode: options.validReason,
          hidden: true,
        }),
      );
      expect(hidden).toMatchObject({ changed: true });
      expect(hidden.rating).toMatchObject({ hidden: true, score: 1 });
      const again = expectOk(
        await ratings.moderate({
          bookingId: rated,
          adminRef: "a1",
          reasonCode: options.validReason,
          hidden: true,
        }),
      );
      expect(again.changed).toBe(false);
      const restored = expectOk(
        await ratings.moderate({
          bookingId: rated,
          adminRef: "a1",
          reasonCode: options.validReason,
          hidden: false,
        }),
      );
      expect(restored.rating.hidden).toBe(false);
      expect(restored.rating.score).toBe(1);
    });
  });
}
