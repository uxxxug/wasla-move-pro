/**
 * الغرض: يشغّلُ حالاتِ استخدامِ الحجزِ على البديلِ المرجعيِّ في الذاكرةِ، ويُثبِتُ
 *   عقدَ التكافؤِ نفسَه الذي يُشغَّلُ على PostgreSQL في اختبارِ التكاملِ (البند `WR-90`).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 *
 * حدودُ الثقة: هذا الملفُّ لا يُثبِتُ منعَ الحجزِ المزدوجِ تحتَ التزامنِ — ذلكَ
 *   في `tests/integration/booking-concurrency-db.test.ts` على قاعدةٍ حقيقيّة.
 */

import { describe, expect, it } from "bun:test";
import { createBooking, transitionBooking } from "../../packages/application/booking/index.ts";
import { createMemoryBookingRepository } from "../../packages/infrastructure/booking/index.ts";
import { defineBookingRepositoryContract } from "../support/booking-contract.ts";

const CITY_ID = "11111111-1111-4111-8111-111111111111";
const HOUR_MS = 3_600_000;
/** WR-97: يومٌ قادمٌ دائمًا على رأسِ الساعة — طلبٌ بلغت بدايتُه ينتهي فلا يُؤكَّد، فالتاريخُ الثابتُ قنبلةٌ زمنيّة. */
const START = Math.ceil((Date.now() + 3 * 86_400_000) / 3_600_000) * 3_600_000;
const at = (hours: number): Date => new Date(START + hours * HOUR_MS);

const resource = (label: string): string => `res-${label}-${crypto.randomUUID()}`;

async function seededRepository(): Promise<{
  repository: ReturnType<typeof createMemoryBookingRepository>;
  resourceRef: string;
}> {
  const repository = createMemoryBookingRepository();
  const resourceRef = resource("app");
  const availability = await repository.addAvailability({
    cityId: CITY_ID,
    resourceRef,
    startsAt: at(8),
    endsAt: at(18),
  });
  if (!availability.ok) throw new Error("availability seed failed");
  return { repository, resourceRef };
}

describe("حالة استخدام إنشاء الحجز", () => {
  it("تنشئ حجزاً داخل التوفّر وتعيده بمفتاح لا-تكرار", async () => {
    const { repository, resourceRef } = await seededRepository();
    const key = `key-${crypto.randomUUID()}`;
    const command = {
      cityId: CITY_ID,
      resourceRef,
      startsAt: at(9),
      endsAt: at(10),
      idempotencyKey: key,
    };

    const first = await createBooking(repository, command);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.created).toBe(true);
    expect(first.value.booking.status).toBe("requested");

    const again = await createBooking(repository, command);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.value.created).toBe(false);
    expect(again.value.booking.id).toBe(first.value.booking.id);
  });

  it("ترفض المدينة غير الصالحة والمرجع الفارغ والمفتاح الفارغ قبل المنفذ", async () => {
    const { repository, resourceRef } = await seededRepository();

    const badCity = await createBooking(repository, {
      cityId: "not-a-uuid",
      resourceRef,
      startsAt: at(9),
      endsAt: at(10),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(badCity.ok).toBe(false);
    if (!badCity.ok) expect(badCity.error.code).toBe("INVALID_REQUEST");

    const badResource = await createBooking(repository, {
      cityId: CITY_ID,
      resourceRef: "   ",
      startsAt: at(9),
      endsAt: at(10),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(badResource.ok).toBe(false);
    if (!badResource.ok) expect(badResource.error.code).toBe("INVALID_RESOURCE");

    const badKey = await createBooking(repository, {
      cityId: CITY_ID,
      resourceRef,
      startsAt: at(9),
      endsAt: at(10),
      idempotencyKey: "  ",
    });
    expect(badKey.ok).toBe(false);
    if (!badKey.ok) expect(badKey.error.code).toBe("INVALID_IDEMPOTENCY_KEY");

    const badWindow = await createBooking(repository, {
      cityId: CITY_ID,
      resourceRef,
      startsAt: at(10),
      endsAt: at(9),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(badWindow.ok).toBe(false);
    if (!badWindow.ok) expect(badWindow.error.code).toBe("INVALID_WINDOW");
  });
});

describe("حالة استخدام الانتقال", () => {
  it("تنفّذ المسار القانوني وترفض القفز وغير الموجود", async () => {
    const { repository, resourceRef } = await seededRepository();
    const created = await createBooking(repository, {
      cityId: CITY_ID,
      resourceRef,
      startsAt: at(9),
      endsAt: at(10),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const bookingId = created.value.booking.id;

    const confirm = await transitionBooking(repository, { bookingId, to: "confirmed" });
    expect(confirm.ok).toBe(true);
    if (confirm.ok) expect(confirm.value.booking.status).toBe("confirmed");

    const repeat = await transitionBooking(repository, { bookingId, to: "confirmed" });
    expect(repeat.ok).toBe(true);
    if (repeat.ok) expect(repeat.value.changed).toBe(false);

    const complete = await transitionBooking(repository, { bookingId, to: "completed" });
    expect(complete.ok).toBe(true);
    if (complete.ok) expect(complete.value.booking.status).toBe("completed");

    const revive = await transitionBooking(repository, { bookingId, to: "cancelled" });
    expect(revive.ok).toBe(false);
    if (!revive.ok) expect(revive.error.code).toBe("ILLEGAL_TRANSITION");

    const missing = await transitionBooking(repository, {
      bookingId: crypto.randomUUID(),
      to: "confirmed",
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("BOOKING_NOT_FOUND");
  });

  it("ترفض حالة غير معروفة أو عودة إلى requested", async () => {
    const { repository, resourceRef } = await seededRepository();
    const created = await createBooking(repository, {
      cityId: CITY_ID,
      resourceRef,
      startsAt: at(9),
      endsAt: at(10),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const unknown = await transitionBooking(repository, {
      bookingId: created.value.booking.id,
      to: "archived",
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.code).toBe("INVALID_REQUEST");

    const back = await transitionBooking(repository, {
      bookingId: created.value.booking.id,
      to: "requested",
    });
    expect(back.ok).toBe(false);
    if (!back.ok) expect(back.error.code).toBe("ILLEGAL_TRANSITION");
  });
});

defineBookingRepositoryContract({
  name: "عقد منفذ الحجز: البديل المرجعي في الذاكرة",
  makeRepository: () => createMemoryBookingRepository(),
  cityId: CITY_ID,
});

describe("WR-97 — مهلةُ الطلبِ المعلَّقِ في البديلِ المرجعيّ", () => {
  async function clocked(): Promise<{
    repository: ReturnType<typeof createMemoryBookingRepository>;
    resourceRef: string;
    advanceTo: (hours: number) => void;
  }> {
    let clock = at(0).getTime();
    const repository = createMemoryBookingRepository(() => new Date(clock));
    const resourceRef = resource("hold");
    const availability = await repository.addAvailability({
      cityId: CITY_ID,
      resourceRef,
      startsAt: at(8),
      endsAt: at(18),
    });
    if (!availability.ok) throw new Error("availability seed failed");
    return { repository, resourceRef, advanceTo: (hours) => (clock = at(hours).getTime()) };
  }

  const command = (resourceRef: string, from: number, to: number) => ({
    cityId: CITY_ID,
    resourceRef,
    startsAt: at(from),
    endsAt: at(to),
    idempotencyKey: `key-${crypto.randomUUID()}`,
  });

  it("بلوغُ البدايةِ يختمُ الطلبَ expired: لا تأكيدَ ولا إلغاء، والتكرارُ بالجوابِ نفسِه", async () => {
    const { repository, resourceRef, advanceTo } = await clocked();
    const created = await createBooking(repository, command(resourceRef, 9, 10));
    if (!created.ok) throw new Error(created.error.code);
    const id = created.value.booking.id;
    advanceTo(9);
    for (const to of ["confirmed", "cancelled"] as const) {
      const result = await transitionBooking(repository, { bookingId: id, to });
      expect(result.ok ? "ok" : result.error.code).toBe("HOLD_EXPIRED");
    }
    const found = await repository.findById(id);
    expect(found.ok && found.value?.status).toBe("expired");
  });

  it("طلبٌ ميّتٌ لا يحجبُ حجزًا جديدًا على الموردِ نفسِه؛ والمؤكَّدُ يبقى حاجبًا", async () => {
    const { repository, resourceRef, advanceTo } = await clocked();
    const stale = await createBooking(repository, command(resourceRef, 9, 10));
    const kept = await createBooking(repository, command(resourceRef, 11, 12));
    if (!stale.ok || !kept.ok) throw new Error("seed failed");
    expect(
      (await transitionBooking(repository, { bookingId: kept.value.booking.id, to: "confirmed" }))
        .ok,
    ).toBe(true);
    advanceTo(9.5);
    const replaced = await createBooking(repository, command(resourceRef, 9.5, 10));
    expect(replaced.ok).toBe(true);
    const blocked = await createBooking(repository, command(resourceRef, 11, 12));
    expect(blocked.ok ? "ok" : blocked.error.code).toBe("BOOKING_OVERLAP");
  });
});
