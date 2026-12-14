/**
 * الغرض: يُثبِتُ قواعدَ تقييمِ الحجزِ على البديلِ المرجعيِّ في الذاكرة (البند `WR-90` ·
 *   الشريحة 2)، ويُشغِّلُ عقدَ التكافؤِ نفسَه الذي يُشغَّلُ على PostgreSQL.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { makeBookingWindow } from "../../packages/domain/booking/booking-lifecycle.ts";
import {
  isRatingEditable,
  normalizeRatingInput,
  ratingEditClosesAt,
} from "../../packages/domain/booking/booking-rating.ts";
import {
  createMemoryBookingRatingRepository,
  createMemoryBookingRepository,
} from "../../packages/infrastructure/booking/index.ts";
import { defineBookingRatingContract } from "../support/booking-rating-contract.ts";

const CITY_ID = "11111111-1111-4111-8111-111111111111";
const HOUR_MS = 3_600_000;
const WINDOW_HOURS = 72;
const REASONS = ["abusive_content", "restore_after_review"] as const;

/** WR-97: يومٌ قادمٌ على رأسِ الساعة؛ ساعةُ المِنصّةِ المحقونةُ تبدأُ قبلَه فلا ينتهي طلبٌ قبلَ تأكيدِه. */
const FUTURE = Math.ceil((Date.now() + 3 * 86_400_000) / HOUR_MS) * HOUR_MS;
const future = (hours: number): Date => new Date(FUTURE + hours * HOUR_MS);

function harness() {
  let clock = Date.now();
  const now = () => new Date(clock);
  const bookings = createMemoryBookingRepository(now);
  const ratings = createMemoryBookingRatingRepository({
    bookings,
    windowHours: () => WINDOW_HOURS,
    adminReasons: REASONS,
    now,
  });
  return {
    bookings,
    ratings,
    elapse: async (_bookingId: string, hours: number) => {
      clock += hours * HOUR_MS;
    },
  };
}

let current = harness();

defineBookingRatingContract({
  name: "عقد تقييم الحجز: الذاكرة",
  make: () => {
    current = harness();
    return { bookings: current.bookings, ratings: current.ratings };
  },
  cityId: CITY_ID,
  windowHours: WINDOW_HOURS,
  elapse: (bookingId, hours) => current.elapse(bookingId, hours),
  validReason: "abusive_content",
});

describe("قواعد تقييم الحجز النقيّة", () => {
  const window = makeBookingWindow(new Date(0), new Date(HOUR_MS));
  if (!window.ok) throw new Error("window");
  const base = {
    id: "b",
    cityId: CITY_ID,
    resourceRef: "r",
    window: window.value,
    idempotencyKey: "k",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };

  it("النافذةُ من completedAt والحدُّ حصريّ", () => {
    const completedAt = new Date(Date.UTC(2026, 11, 20));
    const closes = ratingEditClosesAt({ ...base, status: "completed", completedAt }, WINDOW_HOURS);
    if (!closes.ok) throw new Error(closes.error.code);
    expect(closes.value.getTime() - completedAt.getTime()).toBe(WINDOW_HOURS * HOUR_MS);
    expect(isRatingEditable(closes.value, new Date(closes.value.getTime() - 1))).toBe(true);
    expect(isRatingEditable(closes.value, closes.value)).toBe(false);
  });

  it("غيرُ المكتملِ لا نافذةَ له، والإعدادُ غيرُ الموجبِ يُغلِقُ ولا يفتح", () => {
    const notDone = ratingEditClosesAt({ ...base, status: "confirmed", completedAt: null }, 72);
    expect(notDone.ok ? "ok" : notDone.error.code).toBe("BOOKING_NOT_COMPLETED");
    const done = { ...base, status: "completed" as const, completedAt: new Date(0) };
    for (const bad of [0, -1, Number.NaN]) {
      const result = ratingEditClosesAt(done, bad);
      expect(result.ok ? "ok" : result.error.code).toBe("STORE_ERROR");
    }
  });

  it("التطبيعُ يقشِّرُ المرجعَ، ولا حقلَ نصٍّ حرٍّ في المُخرَج", () => {
    const result = normalizeRatingInput({ raterRef: " u1 ", score: 3 });
    expect(result).toEqual({ ok: true, value: { raterRef: "u1", score: 3 } });
  });

  it("كلُّ تغييرٍ يُكتَبُ في سجلِّ التدقيق، والإعادةُ المطابقةُ لا تكتب", async () => {
    const h = harness();
    const ref = "r-audit";
    await h.bookings.addAvailability({
      cityId: CITY_ID,
      resourceRef: ref,
      startsAt: future(8),
      endsAt: future(18),
    });
    const created = await h.bookings.create({
      cityId: CITY_ID,
      resourceRef: ref,
      startsAt: future(9),
      endsAt: future(10),
      idempotencyKey: "k-audit",
    });
    if (!created.ok) throw new Error(created.error.code);
    const id = created.value.booking.id;
    await h.bookings.transition(id, "confirmed");
    await h.bookings.transition(id, "completed");
    await h.ratings.rate({ bookingId: id, raterRef: "u1", score: 5 });
    await h.ratings.rate({ bookingId: id, raterRef: "u1", score: 5 });
    await h.ratings.rate({ bookingId: id, raterRef: "u1", score: 3 });
    await h.ratings.moderate({
      bookingId: id,
      adminRef: "a1",
      reasonCode: "abusive_content",
      hidden: true,
    });
    expect(h.ratings.audit().map((entry) => entry.action)).toEqual([
      "created",
      "edited",
      "admin_hidden",
    ]);
    expect(h.ratings.audit()[2]?.reasonCode).toBe("abusive_content");
  });
});
