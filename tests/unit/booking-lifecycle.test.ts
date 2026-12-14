/**
 * الغرض: يثبتُ نطاقَ دورةِ حياةِ الحجزِ وحدَه: نافذةٌ صالحةٌ، تداخلٌ بنصفِ
 *   فترةٍ مفتوحةٍ `[)`، آلةُ حالةٍ ترفضُ غيرَ القانونيِّ، وتطبيعُ المراجعِ
 *   والمفاتيح (البند `WR-90`).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import type { Booking } from "../../packages/domain/booking/booking-lifecycle.ts";
import {
  BOOKING_TRANSITIONS,
  canTransition,
  makeBookingWindow,
  normalizeIdempotencyKey,
  normalizeResourceRef,
  transitionBookingStatus,
  windowsOverlap,
} from "../../packages/domain/booking/booking-lifecycle.ts";

const HOUR_MS = 3_600_000;
const START = Date.UTC(2026, 11, 20, 8, 0, 0);
const at = (hours: number): Date => new Date(START + hours * HOUR_MS);

function booking(status: Booking["status"]): Booking {
  return {
    id: crypto.randomUUID(),
    cityId: crypto.randomUUID(),
    resourceRef: "vehicle-1",
    window: { startsAt: at(9), endsAt: at(10) },
    status,
    idempotencyKey: crypto.randomUUID(),
    createdAt: at(8),
    updatedAt: at(8),
    completedAt: null,
  };
}

describe("نافذة الحجز", () => {
  it("تقبل نافذةً صحيحةً وترفض المقلوبة أو المتساوية", () => {
    const valid = makeBookingWindow(at(9), at(10));
    expect(valid.ok).toBe(true);

    expect(makeBookingWindow(at(10), at(9)).ok).toBe(false);
    const equal = makeBookingWindow(at(9), at(9));
    expect(equal.ok).toBe(false);
    if (!equal.ok) expect(equal.error.code).toBe("INVALID_WINDOW");
  });

  it("ترفض تاريخاً غير صالح", () => {
    const result = makeBookingWindow(new Date(Number.NaN), at(10));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_WINDOW");
  });
});

describe("تداخل النوافذ", () => {
  it("يعتبر التلاصق على الحدود غير متداخل", () => {
    expect(
      windowsOverlap({ startsAt: at(9), endsAt: at(10) }, { startsAt: at(10), endsAt: at(11) }),
    ).toBe(false);
    expect(
      windowsOverlap({ startsAt: at(10), endsAt: at(11) }, { startsAt: at(9), endsAt: at(10) }),
    ).toBe(false);
  });

  it("يكتشف التداخل الجزئي والاحتواء", () => {
    expect(
      windowsOverlap({ startsAt: at(9), endsAt: at(11) }, { startsAt: at(10), endsAt: at(12) }),
    ).toBe(true);
    expect(
      windowsOverlap({ startsAt: at(9), endsAt: at(12) }, { startsAt: at(10), endsAt: at(11) }),
    ).toBe(true);
    expect(
      windowsOverlap({ startsAt: at(9), endsAt: at(12) }, { startsAt: at(9), endsAt: at(12) }),
    ).toBe(true);
  });
});

describe("آلة حالة الحجز", () => {
  it("تعريفها مغلق على الحالات الستّ (WR-97 أضاف expired نهائيّةً)", () => {
    expect(Object.keys(BOOKING_TRANSITIONS).sort()).toEqual(
      ["cancelled", "completed", "confirmed", "expired", "rejected", "requested"].sort(),
    );
    expect(BOOKING_TRANSITIONS.expired).toEqual([]);
    // لا يصلُ المستخدمُ إلى expired بانتقال: يختمُه النظامُ عندَ انقضاءِ المهلة وحدَه.
    expect(BOOKING_TRANSITIONS.requested).not.toContain("expired");
    expect(canTransition("expired", "confirmed")).toBe(false);
    expect(BOOKING_TRANSITIONS.rejected).toEqual([]);
    expect(BOOKING_TRANSITIONS.cancelled).toEqual([]);
    expect(BOOKING_TRANSITIONS.completed).toEqual([]);
  });

  it("تسمح بالمسار القانوني وترفض القفز والإحياء", () => {
    expect(canTransition("requested", "confirmed")).toBe(true);
    expect(canTransition("requested", "cancelled")).toBe(true);
    expect(canTransition("confirmed", "completed")).toBe(true);
    expect(canTransition("confirmed", "cancelled")).toBe(true);
    expect(canTransition("requested", "completed")).toBe(false);
    expect(canTransition("cancelled", "confirmed")).toBe(false);
    expect(canTransition("completed", "cancelled")).toBe(false);
    // الرفضُ على المعلَّقِ وحدَه، ولا يُحيا المرفوض.
    expect(canTransition("requested", "rejected")).toBe(true);
    expect(canTransition("confirmed", "rejected")).toBe(false);
    expect(canTransition("rejected", "confirmed")).toBe(false);
    expect(canTransition("rejected", "requested")).toBe(false);
  });

  it("تعيد changed=false للحالة نفسها وترفض غير القانوني برمز", () => {
    const same = transitionBookingStatus(booking("requested"), "requested");
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.value.changed).toBe(false);

    const illegal = transitionBookingStatus(booking("requested"), "completed");
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.error.code).toBe("ILLEGAL_TRANSITION");

    const legal = transitionBookingStatus(booking("requested"), "confirmed");
    expect(legal.ok).toBe(true);
    if (legal.ok) expect(legal.value).toEqual({ status: "confirmed", changed: true });
  });
});

describe("تطبيع المدخلات", () => {
  it("يقصّ الفراغات ويرفض الفارغ والطويل", () => {
    const trimmed = normalizeResourceRef("  vehicle-1  ");
    expect(trimmed.ok).toBe(true);
    if (trimmed.ok) expect(trimmed.value).toBe("vehicle-1");

    expect(normalizeResourceRef("   ").ok).toBe(false);
    expect(normalizeResourceRef("x".repeat(201)).ok).toBe(false);

    const key = normalizeIdempotencyKey("  key-1 ");
    expect(key.ok).toBe(true);
    if (key.ok) expect(key.value).toBe("key-1");
    expect(normalizeIdempotencyKey("").ok).toBe(false);
  });
});
