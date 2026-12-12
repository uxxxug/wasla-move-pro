/**
 * الغرض: يثبتُ على PostgreSQL حقيقيٍّ عقدَ منفذِ الحجزِ نفسَه الذي يُشغَّلُ على
 *   البديلِ المرجعيِّ، ويثبتُ ما لا تُنمذِجُه الذاكرة: أنّ عدّةَ إنشاءاتٍ متداخلةٍ
 *   متوازيةٍ لا يُثبِّتُ منها إلّا واحد، وأنّ غيرَ المتداخلةِ تنجحُ كلُّها، وأنّ
 *   المفتاحَ نفسَه تحتَ السباقِ يُنتِجُ صفًّا واحدًا (البند `WR-90` · `ADR 0342`).
 * الحالة: منفّذ فعلياً — يُشغَّلُ في CI على قاعدةِ PostgreSQL، ويُتخطّى محليًّا
 *   بلا `TEST_DATABASE_URL` (مُسجَّلٌ في `scripts/lib/skip-registry.ts`).
 * ينتمي إلى: tests/integration
 *
 * ## كيف يُقاسُ التزامنُ فعلًا
 *   كلُّ طلبٍ يفتحُ اتّصالَه المستقلَّ (`max: 1`) فيصيرُ له backendٌ في الخادمِ.
 *   لو استُخدمَ اتّصالٌ واحدٌ لصارَ الطلبُ الثاني في الطابورِ فقاسَ الاختبارُ
 *   الترتيبَ لا السباق. والنتيجةُ محسومةٌ سواءٌ تصادمتِ المعاملاتُ فعلًا أم
 *   تسلسلت: قيدُ `EXCLUDE` يرفضُ كلَّ متداخلٍ بعدَ الأوّلِ في الحالتَين.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { BookingRepository } from "../../packages/application/booking/ports.ts";
import type { BookingFailure } from "../../packages/domain/booking/booking-lifecycle.ts";
import { createPostgresBookingRepository } from "../../packages/infrastructure/booking/index.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import type { Result } from "../../packages/shared/result/index.ts";
import { defineBookingRepositoryContract } from "../support/booking-contract.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const HOUR_MS = 3_600_000;
const DAY_START = Date.UTC(2026, 11, 20, 8, 0, 0);
const at = (hours: number): Date => new Date(DAY_START + hours * HOUR_MS);
const resource = (label: string): string => `res-${label}-${crypto.randomUUID()}`;

let sql: Sql;
let cityId = "";

function requiredUrl(): string {
  if (DATABASE_URL === undefined) throw new Error("TEST_DATABASE_URL missing");
  return DATABASE_URL;
}

/** اتّصالٌ مستقلٌّ لكلِّ طلبٍ — وإلّا قِيسَ الترتيبُ لا التزامن. */
async function withConnection<T>(run: (repository: BookingRepository) => Promise<T>): Promise<T> {
  const connection = createSql({ connectionString: requiredUrl(), max: 1 });
  try {
    return await run(createPostgresBookingRepository(connection));
  } finally {
    await connection.end();
  }
}

async function avail(resourceRef: string): Promise<void> {
  const result = await createPostgresBookingRepository(sql).addAvailability({
    cityId,
    resourceRef,
    startsAt: at(8),
    endsAt: at(18),
  });
  if (!result.ok) throw new Error(`availability seed failed: ${result.error.code}`);
}

function codes(results: readonly Result<unknown, BookingFailure>[]): string[] {
  return results
    .filter((result) => !result.ok)
    .map((result) => (result.ok ? "OK" : result.error.code))
    .sort();
}

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;
  sql = createSql({ connectionString: DATABASE_URL });
  const city = (await sql<{ id: string }[]>`select id from cities order by code limit 1`)[0];
  if (!city) throw new Error("city missing");
  cityId = city.id;
});

afterAll(async () => {
  if (DATABASE_URL !== undefined) await sql.end();
});

describeIf("WR-90 — الحجزُ على قاعدةٍ حقيقيّة: عقدُ التكافؤِ ومنعُ التداخلِ تحتَ التزامن", () => {
  defineBookingRepositoryContract({
    name: "عقد منفذ الحجز: PostgreSQL",
    makeRepository: () => createPostgresBookingRepository(sql),
    cityId: () => cityId,
  });

  it("ثمانيةُ إنشاءاتٍ متداخلةٍ متوازيةٍ: واحدٌ فقط يُثبَّتُ والباقي يُرفَضُ بالتداخل", async () => {
    const ref = resource("race");
    await avail(ref);
    const sameWindow = { startsAt: at(9), endsAt: at(11) };

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        withConnection((repository) =>
          repository.create({
            cityId,
            resourceRef: ref,
            startsAt: sameWindow.startsAt,
            endsAt: sameWindow.endsAt,
            idempotencyKey: crypto.randomUUID(),
          }),
        ),
      ),
    );

    const winners = results.filter((result) => result.ok && result.value.created);
    expect(winners.length).toBe(1);
    expect(codes(results)).toEqual(Array.from({ length: 7 }, () => "BOOKING_OVERLAP"));

    const persisted = await sql<{ count: number }[]>`
      select count(*)::int as count from bookings
       where city_id = ${cityId}::uuid and resource_ref = ${ref}
         and status in ('requested', 'confirmed')`;
    expect(persisted[0]?.count).toBe(1);
  });

  it("حجزانِ غيرُ متداخلَينِ متوازيانِ ينجحانِ كلاهما", async () => {
    const ref = resource("parallel-ok");
    await avail(ref);

    const results = await Promise.all([
      withConnection((repository) =>
        repository.create({
          cityId,
          resourceRef: ref,
          startsAt: at(9),
          endsAt: at(10),
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
      withConnection((repository) =>
        repository.create({
          cityId,
          resourceRef: ref,
          startsAt: at(10),
          endsAt: at(11),
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
    ]);

    expect(results.every((result) => result.ok && result.value.created)).toBe(true);
    const persisted = await sql<{ count: number }[]>`
      select count(*)::int as count from bookings
       where city_id = ${cityId}::uuid and resource_ref = ${ref}`;
    expect(persisted[0]?.count).toBe(2);
  });

  it("المفتاحُ نفسُه تحتَ السباقِ يُنتِجُ صفًّا واحدًا ويعيدُه للجميع", async () => {
    const ref = resource("same-key");
    await avail(ref);
    const key = `key-${crypto.randomUUID()}`;
    const window = { startsAt: at(9), endsAt: at(10) };

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        withConnection((repository) =>
          repository.create({
            cityId,
            resourceRef: ref,
            startsAt: window.startsAt,
            endsAt: window.endsAt,
            idempotencyKey: key,
          }),
        ),
      ),
    );

    expect(results.every((result) => result.ok)).toBe(true);
    const ids = new Set(results.map((result) => (result.ok ? result.value.booking.id : "failed")));
    expect(ids.size).toBe(1);
    expect(results.filter((result) => result.ok && result.value.created).length).toBe(1);

    const persisted = await sql<{ count: number }[]>`
      select count(*)::int as count from bookings
       where city_id = ${cityId}::uuid and resource_ref = ${ref}`;
    expect(persisted[0]?.count).toBe(1);
  });
});
