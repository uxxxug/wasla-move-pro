/**
 * الغرض: `WR-83` على قاعدةٍ حقيقيّة — لا يُسنَدُ طلبٌ لسائقٍ عُلِّقَ أو رُفِضَ توثيقُه بعدَ أن
 *   صدرَ له العرض. يُقاسُ المساران الكاتبانِ للإسناد:
 *   ــ `claim_ride` الفوريّ (نافذةُ قرارِ الراكب 0): رمزُ `OFFER_NOT_VALID` ولا أثر.
 *   ــ `rider_decide_candidate` (نافذة 30 ث، `WR-09`): مرشَّحٌ عُلِّقَ أثناءَ النافذة ⇒
 *      `CANDIDATE_EXPIRED` ويُحرَّرُ الحجز، ولا إسناد.
 *   ــ الضابطُ الإيجابيّ: سائقٌ موثَّقٌ يُسنَدُ كما كان، وإعادةُ التوثيقِ تُعيدُ الأهليّة.
 *   ــ السباق: تعليقٌ غيرُ مُثبَّتٍ يمسكُ صفَّ السائقِ ⇒ `claim_ride` ينتظرُ القفلَ ثمَّ يقرأُ
 *      الحالةَ المُثبَّتةَ فيرفض (قفلُ الصفِّ نفسِه، لا نافذةَ بينَ فحصٍ وكتابة).
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`. الحالتانِ الأُولَيانِ داخلَ
 *   معاملةٍ تُلغى عن قصد؛ والسباقُ يزرعُ صفوفاً مُثبَّتةً ويحذفُها في آخرِه.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { TransactionSql } from "postgres";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

type Tx = TransactionSql<Record<string, never>>;
type Q = Sql | Tx;

interface Payload {
  readonly ok?: boolean;
  readonly error?: string;
  readonly pending_rider?: boolean;
  readonly [key: string]: unknown;
}

class Rollback extends Error {}

const PICK = "st_setsrid(st_makepoint(39.1925, 21.4858), 4326)::geography";

interface Seed {
  readonly cityId: string;
  readonly driverId: string;
  readonly driverUserId: string;
  readonly riderId: string;
  readonly riderUserId: string;
  readonly riderTelegramId: number;
}

async function seed(q: Q, code: string, base: number): Promise<Seed> {
  const [city] = await q<{ id: string }[]>`
    insert into cities (code, name_ar, name_en, is_active)
    values (${code}, ${`مدينة ${code}`}, ${code}, false) returning id`;
  if (city === undefined) throw new Error("تعذّرَ زرعُ المدينة");
  const [du] = await q<{ id: string }[]>`
    insert into users (city_id, telegram_id, role, full_name, phone)
    values (${city.id}, ${base + 1}, 'driver', 'سائقُ WR-83', ${`+9665${base + 1}`}) returning id`;
  if (du === undefined) throw new Error("تعذّرَ زرعُ مستخدمِ السائق");
  const [driver] = await q<{ id: string }[]>`
    insert into drivers (city_id, user_id, verification_status, vehicle_type, plate_number)
    values (${city.id}, ${du.id}, 'verified'::verification_status, 'سيدان', ${`و ر ق ${base % 10_000}`})
    returning id`;
  if (driver === undefined) throw new Error("تعذّرَ زرعُ السائق");
  await q`insert into driver_availability (driver_id, city_id, is_available)
          values (${driver.id}, ${city.id}, true)`;
  const [ru] = await q<{ id: string }[]>`
    insert into users (city_id, telegram_id, role, full_name, phone, language_code)
    values (${city.id}, ${base + 2}, 'rider', 'راكبةُ WR-83', ${`+9665${base + 2}`}, 'ar') returning id`;
  if (ru === undefined) throw new Error("تعذّرَ زرعُ مستخدمِ الراكبة");
  const [rider] = await q<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${city.id}, ${ru.id}) returning id`;
  if (rider === undefined) throw new Error("تعذّرَ زرعُ الراكبة");
  return {
    cityId: city.id,
    driverId: driver.id,
    driverUserId: du.id,
    riderId: rider.id,
    riderUserId: ru.id,
    riderTelegramId: base + 2,
  };
}

/** طلبٌ `searching` وعرضٌ معلَّقٌ لسائقِ البذرة — كما يصنعُهما البثُّ لسائقٍ موثَّق. */
async function orderWithOffer(q: Q, s: Seed): Promise<string> {
  const [order] = await q<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, pickup_label)
    values (${s.cityId}, ${s.riderId}, 'transport'::service_type, 'searching'::order_status,
            ${q.unsafe(PICK)}, 'نقطةُ الانطلاق')
    returning id`;
  if (order === undefined) throw new Error("تعذّرَ زرعُ الطلب");
  await q`insert into order_offers (city_id, order_id, driver_id, round, status, expires_at)
          values (${s.cityId}, ${order.id}, ${s.driverId}, 1, 'pending'::offer_status,
                  now() + make_interval(secs => 120))`;
  return order.id;
}

async function claim(q: Q, orderId: string, driverId: string): Promise<Payload> {
  const [row] = await q<
    { r: Payload }[]
  >`select claim_ride(${orderId}::uuid, ${driverId}::uuid) as r`;
  if (row === undefined) throw new Error("لا ردَّ من claim_ride");
  return row.r;
}

async function orderState(
  q: Q,
  orderId: string,
): Promise<{ status: string; assigned: string | null; candidate: string | null }> {
  const [row] = await q<{ status: string; assigned: string | null; candidate: string | null }[]>`
    select status::text as status, assigned_driver_id as assigned, candidate_driver_id as candidate
      from orders where id = ${orderId}`;
  if (row === undefined) throw new Error("الطلبُ مفقود");
  return row;
}

async function setStatus(q: Q, driverId: string, status: string): Promise<void> {
  await q`update drivers set verification_status = ${status}::verification_status,
                 verification_note = ${status === "rejected" ? "WR-83" : null}
           where id = ${driverId}`;
}

/** يحذفُ كلَّ ما زرعَه اختبارُ السباقِ لمدينتِه — قبلَه (بقايا جريةٍ منقطعة) وبعدَه. */
async function purgeCity(q: Sql, code: string): Promise<void> {
  const ids = (await q<{ id: string }[]>`select id from cities where code = ${code}`).map(
    (r) => r.id,
  );
  if (ids.length === 0) return;
  const users = q`select id from users where city_id in ${q(ids)}`;
  const orders = q`select id from orders where city_id in ${q(ids)}`;
  await q`delete from audit_log where entity_type = 'order' and entity_id in (${orders})`;
  await q`delete from notification_outbox where order_id in (${orders})`;
  await q`delete from order_offers where city_id in ${q(ids)}`;
  await q`delete from orders where city_id in ${q(ids)}`;
  await q`delete from driver_availability where city_id in ${q(ids)}`;
  await q`delete from riders where city_id in ${q(ids)}`;
  await q`delete from drivers where city_id in ${q(ids)}`;
  await q`delete from users where id in (${users})`;
  // شواهدُ الرموزِ `restrict` (WR-62) يتركُها حذفُ المستخدم: تُحذَفُ صراحةً قبلَ المدينة.
  await q`delete from wasla_code_tombstones where city_id in ${q(ids)}`;
  await q`delete from platform_settings where city_id in ${q(ids)}`;
  await q`delete from cities where id in ${q(ids)}`;
}

describeIf("WR-83 — لا إسنادَ لسائقٍ غيرِ موثَّقٍ لحظةَ القبول", () => {
  let sql: Sql;
  let other: Sql;

  beforeAll(() => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    other = createSql({ connectionString: DATABASE_URL as string });
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await other.end({ timeout: 5 });
  });

  it("claim_ride: موثَّقٌ يُسنَد · معلَّقٌ/مرفوضٌ بعدَ العرضِ يُرَدُّ OFFER_NOT_VALID بلا أثر · إعادةُ التوثيقِ تُعيدُه", async () => {
    let reached = false;
    try {
      await sql.begin(async (tx) => {
        const s = await seed(tx, "wr83a", 900_083_100);

        // الضابطُ الإيجابيّ.
        const ok = await orderWithOffer(tx, s);
        expect((await claim(tx, ok, s.driverId)).ok).toBe(true);
        expect((await orderState(tx, ok)).assigned).toBe(s.driverId);
        await tx`update orders set status = 'cancelled'::order_status where id = ${ok}`;

        for (const status of ["suspended", "rejected", "pending"]) {
          const order = await orderWithOffer(tx, s);
          await setStatus(tx, s.driverId, status);
          const r = await claim(tx, order, s.driverId);
          expect([status, r.ok, r.error]).toEqual([status, false, "OFFER_NOT_VALID"]);
          expect(await orderState(tx, order)).toEqual({
            status: "searching",
            assigned: null,
            candidate: null,
          });
          await setStatus(tx, s.driverId, "verified");
          // إعادةُ التوثيقِ تُعيدُ الأهليّة: العرضُ نفسُه ما زالَ ساريًا.
          expect((await claim(tx, order, s.driverId)).ok).toBe(true);
          await tx`update orders set status = 'cancelled'::order_status where id = ${order}`;
        }
        reached = true;
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    expect(reached).toBe(true);
  });

  it("rider_decide_candidate: مرشَّحٌ عُلِّقَ أثناءَ نافذةِ الراكبِ ⇒ CANDIDATE_EXPIRED ويُحرَّرُ الحجز", async () => {
    let reached = false;
    try {
      await sql.begin(async (tx) => {
        const s = await seed(tx, "wr83b", 900_083_200);
        await tx`insert into platform_settings (city_id, key, value, value_type, description_ar)
                 values (${s.cityId}::uuid, 'rider_choice_window_seconds', to_jsonb(30), 'number', 'WR-83 test')
                 on conflict (city_id, key) do update set value = excluded.value`;

        // الضابطُ الإيجابيّ: موثَّقٌ يُحجَزُ ثمَّ يقبلُه الراكب.
        const ok = await orderWithOffer(tx, s);
        expect((await claim(tx, ok, s.driverId)).pending_rider).toBe(true);
        const [acc] = await tx<{ r: Payload }[]>`
          select rider_decide_candidate(${s.riderTelegramId}::bigint, ${ok}::uuid, ${s.driverId}::uuid, true) as r`;
        expect(acc?.r.ok).toBe(true);
        expect((await orderState(tx, ok)).assigned).toBe(s.driverId);
        await tx`update orders set status = 'cancelled'::order_status where id = ${ok}`;

        // العطل: حُجِزَ موثَّقاً، ثمَّ عُلِّقَ قبلَ قرارِ الراكب.
        const order = await orderWithOffer(tx, s);
        expect((await claim(tx, order, s.driverId)).pending_rider).toBe(true);
        expect((await orderState(tx, order)).candidate).toBe(s.driverId);
        await setStatus(tx, s.driverId, "suspended");
        const [dec] = await tx<{ r: Payload }[]>`
          select rider_decide_candidate(${s.riderTelegramId}::bigint, ${order}::uuid, ${s.driverId}::uuid, true) as r`;
        expect([dec?.r.ok, dec?.r.error]).toEqual([false, "CANDIDATE_EXPIRED"]);
        expect(await orderState(tx, order)).toEqual({
          status: "searching",
          assigned: null,
          candidate: null,
        });
        reached = true;
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    expect(reached).toBe(true);
  });

  it("السباق: تعليقٌ يمسكُ صفَّ السائقِ ⇒ claim_ride ينتظرُ ثمَّ يقرأُ الحالةَ المُثبَّتةَ فيرفض", async () => {
    await purgeCity(sql, "wr83c"); // بقايا جريةٍ سابقةٍ انقطعت
    const s = await seed(sql, "wr83c", 900_083_300);
    try {
      const order = await orderWithOffer(sql, s);
      let claimResult: Payload | undefined;
      await other.begin(async (tx) => {
        await setStatus(tx, s.driverId, "suspended");
        // القبولُ يبدأُ والتعليقُ لم يُثبَّتْ بعد: ينتظرُ قفلَ صفِّ السائق.
        const pending = claim(sql, order, s.driverId).then((r) => {
          claimResult = r;
        });
        await Bun.sleep(300);
        expect(claimResult).toBeUndefined();
        // يُثبَّتُ التعليقُ بخروجِ المعاملة؛ ثمَّ ننتظرُ القبول.
        void pending;
      });
      for (let i = 0; i < 50 && claimResult === undefined; i++) await Bun.sleep(20);
      expect([claimResult?.ok, claimResult?.error]).toEqual([false, "OFFER_NOT_VALID"]);
      expect((await orderState(sql, order)).assigned).toBeNull();
    } finally {
      await purgeCity(sql, "wr83c");
    }
  });
});
