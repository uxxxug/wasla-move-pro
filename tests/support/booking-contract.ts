/**
 * الغرض: عقدُ تكافؤٍ واحدٌ يُشغَّلُ على كلِّ تطبيقِ منفذِ حجزٍ — الذاكرةِ
 *   وPostgreSQL — فيُثبِتُ أنّ الدلالةَ واحدةٌ لا أنَّ المحرِّكَ واحد (البند `WR-90`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: tests/support
 * يُستخدم من: `tests/unit/booking-application.test.ts` و`tests/integration/booking-concurrency-db.test.ts`.
 * ملاحظات مستقبلية: لا يُضافُ ههنا اختبارُ تزامنٍ؛ سباقُ القاعدةِ يُقاسُ في
 *   اختبارِ التكاملِ لأنّ الذاكرةَ لا تُنمذِجُ التزامنَ أصلًا.
 *
 * ## لماذا عقدٌ مشتركٌ لا اختبارانِ متشابهان
 *   لو كُتِبَ لكلِّ تطبيقٍ اختبارُه لاختلفتِ الحالاتُ المُختبَرةُ بعدَ أوّلِ تعديلٍ،
 *   فصارَ «التكافؤُ» ادّعاءً. العقدُ يُشغِّلُ السيناريو نفسَه على الاثنينِ، فأيُّ
 *   اختلافِ سلوكٍ يُسقِطُ أحدَهما.
 */

import { describe, expect, it } from "bun:test";
import type { BookingRepository } from "../../packages/application/booking/ports.ts";
import type { BookingFailure } from "../../packages/domain/booking/booking-lifecycle.ts";
import type { Result } from "../../packages/shared/result/index.ts";

const HOUR_MS = 3_600_000;
/** WR-97: يومٌ قادمٌ دائمًا على رأسِ الساعة — طلبٌ بلغت بدايتُه ينتهي فلا يُؤكَّد، فالتاريخُ الثابتُ قنبلةٌ زمنيّة. */
const DAY_START = Math.ceil((Date.now() + 3 * 86_400_000) / 3_600_000) * 3_600_000;

function at(hours: number): Date {
  return new Date(DAY_START + hours * HOUR_MS);
}

function expectOk<T>(result: Result<T, BookingFailure>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}`);
  return result.value;
}

function expectCode(result: Result<unknown, BookingFailure>, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code as string).toBe(code);
}

export interface BookingContractOptions {
  readonly name: string;
  readonly makeRepository: () => BookingRepository;
  /**
   * مدينةٌ موجودةٌ فعلاً في القاعدةِ؛ الذاكرةُ لا تتحقّقُ منها. تُمرَّرُ دالّةً
   * حينَ لا يكونُ المعرّفُ معروفًا وقتَ تعريفِ العقدِ (يُقرأُ في `beforeAll`).
   */
  readonly cityId: string | (() => string);
}

export function defineBookingRepositoryContract(options: BookingContractOptions): void {
  const resource = (label: string): string => `res-${label}-${crypto.randomUUID()}`;
  const cityId = (): string =>
    typeof options.cityId === "function" ? options.cityId() : options.cityId;

  describe(options.name, () => {
    it("يرفضُ الحجزَ خارجَ نافذةِ توفّرٍ مُعلَنة", async () => {
      const repository = options.makeRepository();
      const ref = resource("availability");

      expectCode(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
        "OUTSIDE_AVAILABILITY",
      );

      expectOk(
        await repository.addAvailability({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(8),
          endsAt: at(18),
        }),
      );

      const created = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(created.created).toBe(true);
      expect(created.booking.status).toBe("requested");
      expect(created.booking.resourceRef).toBe(ref);
      expect(created.booking.window.startsAt.getTime()).toBe(at(9).getTime());
      expect(created.booking.window.endsAt.getTime()).toBe(at(10).getTime());
    });

    it("يُعيدُ الحجزَ نفسَه لمفتاحِ لا-تكرارٍ مُعادٍ ويرفضُ حمولةً مختلفة", async () => {
      const repository = options.makeRepository();
      const ref = resource("idempotency");
      const key = `key-${crypto.randomUUID()}`;
      expectOk(
        await repository.addAvailability({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(8),
          endsAt: at(18),
        }),
      );

      const first = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: key,
        }),
      );
      expect(first.created).toBe(true);

      const again = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: key,
        }),
      );
      expect(again.created).toBe(false);
      expect(again.booking.id).toBe(first.booking.id);

      expectCode(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(11),
          endsAt: at(12),
          idempotencyKey: key,
        }),
        "IDEMPOTENCY_CONFLICT",
      );
    });

    it("يرفضُ التداخلَ ويقبلُ التلاصقَ على حدودِ النافذة", async () => {
      const repository = options.makeRepository();
      const ref = resource("overlap");
      expectOk(
        await repository.addAvailability({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(8),
          endsAt: at(18),
        }),
      );

      expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
      );

      expectCode(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9.5),
          endsAt: at(10.5),
          idempotencyKey: crypto.randomUUID(),
        }),
        "BOOKING_OVERLAP",
      );

      const adjacent = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(10),
          endsAt: at(11),
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(adjacent.created).toBe(true);
    });

    it("يرفضُ الانتقالَ غيرَ القانونيِّ ويقبلُ المسارَ القانونيَّ", async () => {
      const repository = options.makeRepository();
      const ref = resource("transitions");
      expectOk(
        await repository.addAvailability({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(8),
          endsAt: at(18),
        }),
      );
      const created = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
      );

      expectCode(
        await repository.transition(created.booking.id, "completed"),
        "ILLEGAL_TRANSITION",
      );

      const confirmed = expectOk(await repository.transition(created.booking.id, "confirmed"));
      expect(confirmed.changed).toBe(true);
      expect(confirmed.booking.status).toBe("confirmed");

      const completed = expectOk(await repository.transition(created.booking.id, "completed"));
      expect(completed.changed).toBe(true);
      expect(completed.booking.status).toBe("completed");

      expectCode(
        await repository.transition(created.booking.id, "cancelled"),
        "ILLEGAL_TRANSITION",
      );
    });

    it("يُحرِّرُ الإلغاءُ الفترةَ فيصيرُ الحجزُ المتداخلُ ممكنًا", async () => {
      const repository = options.makeRepository();
      const ref = resource("release");
      expectOk(
        await repository.addAvailability({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(8),
          endsAt: at(18),
        }),
      );

      const first = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
      );

      expectCode(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
        "BOOKING_OVERLAP",
      );

      const cancelled = expectOk(await repository.transition(first.booking.id, "cancelled"));
      expect(cancelled.booking.status).toBe("cancelled");

      const replacement = expectOk(
        await repository.create({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
      );
      expect(replacement.created).toBe(true);
      expect(replacement.booking.id).not.toBe(first.booking.id);
    });

    it("الرفضُ على المعلَّقِ وحدَه، نهائيٌّ، ويُحرِّرُ الفترة؛ والإكمالُ يختمُ completedAt", async () => {
      const repository = options.makeRepository();
      const ref = resource("reject");
      expectOk(
        await repository.addAvailability({
          cityId: cityId(),
          resourceRef: ref,
          startsAt: at(8),
          endsAt: at(18),
        }),
      );
      const request = async () =>
        expectOk(
          await repository.create({
            cityId: cityId(),
            resourceRef: ref,
            startsAt: at(9),
            endsAt: at(10),
            idempotencyKey: crypto.randomUUID(),
          }),
        ).booking;

      const first = await request();
      expect(first.completedAt).toBeNull();
      const rejected = expectOk(await repository.transition(first.id, "rejected"));
      expect(rejected.booking.status).toBe("rejected");
      expect(rejected.booking.completedAt).toBeNull();
      expectCode(await repository.transition(first.id, "confirmed"), "ILLEGAL_TRANSITION");

      const second = await request();
      expect(second.id).not.toBe(first.id);
      expectOk(await repository.transition(second.id, "confirmed"));
      expectCode(await repository.transition(second.id, "rejected"), "ILLEGAL_TRANSITION");
      const completed = expectOk(await repository.transition(second.id, "completed"));
      expect(completed.booking.completedAt).toBeInstanceOf(Date);
      const reread = expectOk(await repository.findById(second.id));
      expect(reread?.completedAt?.getTime()).toBe(completed.booking.completedAt?.getTime());
    });
  });
}
