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
/** WR-97: يومٌ قادمٌ دائمًا على رأسِ الساعة — طلبٌ بلغت بدايتُه ينتهي فلا يُؤكَّد، فالتاريخُ الثابتُ قنبلةٌ زمنيّة. */
const DAY_START = Math.ceil((Date.now() + 3 * 86_400_000) / 3_600_000) * 3_600_000;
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

  // تحتَ الحمل: نجاحُ سباقٍ منفردٍ ليسَ دليلًا (قد يتسلسلُ صدفة). جولاتٌ متتاليةٌ
  // من اثني عشرَ إنشاءً متداخلًا متوازيًا، ولكلِّ جولةٍ موردٌ جديد: في كلِّ جولةٍ فائزٌ
  // واحدٌ والباقي BOOKING_OVERLAP حرفًا — لا STORE_ERROR من «deadlock detected» (40P01)
  // كانَ يُسقِطُ الخاسرينَ قبلَ قفلِ التسلسلِ في 20261215130300.
  it("تحتَ الحمل: ستُّ جولاتٍ × ١٢ إنشاءً متداخلًا — فائزٌ واحدٌ لكلِّ جولةٍ ولا STORE_ERROR", async () => {
    const rounds = 6;
    const width = 12;
    for (let round = 0; round < rounds; round += 1) {
      const ref = resource(`load-${round}`);
      await avail(ref);
      const results = await Promise.all(
        Array.from({ length: width }, (_, index) =>
          withConnection((repository) =>
            repository.create({
              cityId,
              resourceRef: ref,
              // نوافذُ مختلفةٌ متداخلةٌ كلُّها في الساعةِ ١٠–١١، لا نافذةٌ واحدةٌ مكرَّرة.
              startsAt: at(9 + (index % 2)),
              endsAt: at(11 + (index % 3)),
              idempotencyKey: crypto.randomUUID(),
            }),
          ),
        ),
      );
      const winners = results.filter((result) => result.ok && result.value.created);
      expect(winners.length).toBe(1);
      expect(codes(results)).toEqual(Array.from({ length: width - 1 }, () => "BOOKING_OVERLAP"));
      const persisted = await sql<{ count: number }[]>`
          select count(*)::int as count from bookings
           where city_id = ${cityId}::uuid and resource_ref = ${ref}
             and status in ('requested', 'confirmed')`;
      expect(persisted[0]?.count).toBe(1);
    }
  }, 30_000);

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

/**
 * التزامنُ بمعاملاتٍ مُمسَكةٍ مفتوحة: لا يكفي أن «تنجحَ واحدةٌ» في سباقٍ قد
 * يتسلسلُ صدفةً؛ هنا نُمسِكُ المعاملةَ الأولى مفتوحةً بعدَ إدراجِها، ونُثبِتُ من
 * `pg_stat_activity` أنّ الثانيةَ المتداخلةَ **تنتظرُ قفلًا فعلًا**، ثمّ نحسمُ
 * الأولى بالتثبيتِ أو التراجع ونقيسُ ما يحدثُ للثانية.
 */
async function rawConnection(): Promise<Sql> {
  return createSql({ connectionString: requiredUrl(), max: 1 });
}

async function waitUntilLockWait(pid: number): Promise<string | null> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const rows = await sql<{ wait_event_type: string | null }[]>`
      select wait_event_type from pg_stat_activity where pid = ${pid}`;
    const kind = rows[0]?.wait_event_type ?? null;
    if (kind === "Lock") return kind;
    await Bun.sleep(20);
  }
  return null;
}

type CreateJson = { ok: boolean; created?: boolean; error?: string };

async function callCreate(
  connection: Sql,
  ref: string,
  startsHour: number,
  endsHour: number,
): Promise<CreateJson> {
  const rows = await connection<{ result: CreateJson }[]>`
    select create_booking(${cityId}::uuid, ${ref}, ${at(startsHour)}, ${at(endsHour)},
                          ${`held-${crypto.randomUUID()}`}) as result`;
  const result = rows[0]?.result;
  if (result === undefined) throw new Error("create_booking returned nothing");
  return result;
}

describeIf("WR-90 — معاملاتٌ مُمسَكةٌ مفتوحة: الانتظارُ على القيدِ فعليٌّ لا مفترَض", () => {
  async function holdFirstThenRace(finish: "commit" | "rollback") {
    const ref = resource(`held-${finish}`);
    await avail(ref);
    const first = await rawConnection();
    const second = await rawConnection();
    try {
      const secondPid = (await second<{ pid: number }[]>`select pg_backend_pid() as pid`)[0]?.pid;
      if (secondPid === undefined) throw new Error("pid missing");
      await first`begin`;
      const held = await callCreate(first, ref, 9, 11);
      expect(held).toMatchObject({ ok: true, created: true });

      // الثانيةُ تتداخلُ ساعةً واحدةً — ولا تُنتظَرُ هنا.
      const pending = callCreate(second, ref, 10, 12);
      const waited = await waitUntilLockWait(secondPid);
      expect(waited).toBe("Lock");

      await (finish === "commit" ? first`commit` : first`rollback`);
      const outcome = await pending;
      const active = await sql<{ count: number }[]>`
        select count(*)::int as count from bookings
         where city_id = ${cityId}::uuid and resource_ref = ${ref}
           and status in ('requested', 'confirmed')`;
      return { outcome, active: active[0]?.count };
    } finally {
      await first.end();
      await second.end();
    }
  }

  it("الأولى مُمسَكةٌ ثمّ تُثبَّت ⇒ الثانيةُ انتظرت القفلَ ثمّ رُفضت BOOKING_OVERLAP", async () => {
    const { outcome, active } = await holdFirstThenRace("commit");
    expect(outcome).toEqual({ ok: false, error: "BOOKING_OVERLAP" });
    expect(active).toBe(1);
  });

  it("الأولى مُمسَكةٌ ثمّ تتراجع ⇒ الثانيةُ انتظرت القفلَ ثمّ نجحت (لا رفضَ زائف)", async () => {
    const { outcome, active } = await holdFirstThenRace("rollback");
    expect(outcome).toMatchObject({ ok: true, created: true });
    expect(active).toBe(1);
  });

  it("الإدراجُ المباشرُ المتداخلُ يتجاوزُ الدالّةَ فيُرفَضُ بالقيدِ نفسِه 23P01", async () => {
    const ref = resource("direct");
    await sql`insert into bookings (city_id, resource_ref, starts_at, ends_at, idempotency_key)
              values (${cityId}::uuid, ${ref}, ${at(9)}, ${at(11)}, ${`d-${crypto.randomUUID()}`})`;
    let code: string | undefined;
    try {
      await sql`insert into bookings (city_id, resource_ref, starts_at, ends_at, idempotency_key)
                values (${cityId}::uuid, ${ref}, ${at(10)}, ${at(12)}, ${`d-${crypto.randomUUID()}`})`;
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe("23P01");
    // الملغى لا يحجزُ: بعدَ الإلغاءِ يُقبَلُ المتداخلُ نفسُه (إعادةُ الحجز).
    await sql`update bookings set status = 'cancelled'
               where city_id = ${cityId}::uuid and resource_ref = ${ref}`;
    await sql`insert into bookings (city_id, resource_ref, starts_at, ends_at, idempotency_key)
              values (${cityId}::uuid, ${ref}, ${at(10)}, ${at(12)}, ${`d-${crypto.randomUUID()}`})`;
  });
});
