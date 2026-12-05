/**
 * الغرض: `WR-48` — استقطابُ المسوّقينَ (Partner-to-Partner) على قاعدةٍ حقيقيّةٍ بكلِّ
 *   الهجرات: الحالاتُ العشرونَ في أمرِ المالكِ 2026-11-11 + التزامنُ والاحتيالُ وعدمُ
 *   تأثّرِ الإحالاتِ المباشرةِ (١٠ ريالاتٍ لكلِّ مؤهَّلٍ · ٥ طلباتٍ للسائقِ · ٣ للعميل).
 *   كلُّ فعلٍ عبرَ دوالِّ القاعدةِ نفسِها التي تناديها البوّابةُ — لا محاكاة.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 * ملاحظات: هويّاتُ تيليجرامَ في المدى 900048000–900048999 حصراً وتُنظَّفُ قبلُ وبعدُ.
 *   «الصرفُ» هنا قيدٌ إداريٌّ في القاعدةِ المحلّيّةِ (لا نظامَ دفعٍ في المشروع) فلا
 *   مدفوعاتٍ حقيقيّة.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const TG_MIN = 900048000;
const TG_MAX = 900048999;

let sql: Sql;
let cityHandle: ActiveCityHandle | undefined;
let cityId = "";
let tgSeq = TG_MIN;
let serviceRiderId = "";
let serviceDriverId = "";

type Json = Record<string, unknown>;

function nextTg(): string {
  tgSeq += 1;
  if (tgSeq > TG_MAX) throw new Error("نفدَ مدى هويّاتِ الاختبار");
  return String(tgSeq);
}

interface Marketer {
  readonly id: string;
  readonly code: string;
  readonly tg: string;
}

async function one<T>(rows: readonly T[]): Promise<T> {
  const row = rows[0];
  if (row === undefined) throw new Error("لا صفّ");
  return row;
}

async function recruitStart(tg: string, code: string): Promise<Json> {
  const row = await one(
    await sql<
      { r: Json }[]
    >`select referral_record_recruit_start(${tg}::bigint, ${code}::text) as r`,
  );
  return row.r;
}

async function registerIndependent(
  tg: string,
  name: string,
  phone: string | null = null,
): Promise<Json> {
  const row = await one(
    await sql<{ r: Json }[]>`
      select referral_register_independent_marketer(
        ${tg}::bigint, ${cityId}::uuid, ${name}::text, null::text, ${phone}::text) as r`,
  );
  return row.r;
}

async function independent(name: string, inviterCode?: string, phone?: string): Promise<Marketer> {
  const tg = nextTg();
  if (inviterCode !== undefined) await recruitStart(tg, inviterCode);
  const r = await registerIndependent(tg, name, phone ?? null);
  expect(r.ok).toBe(true);
  return { id: String(r.marketer_id), code: String(r.code), tg };
}

async function driverMarketer(
  name: string,
  inviterCode?: string,
): Promise<Marketer & { driverId: string; userId: string }> {
  const tg = nextTg();
  if (inviterCode !== undefined) await recruitStart(tg, inviterCode);
  const user = await one(
    await sql<{ id: string }[]>`
      insert into users (city_id, telegram_id, full_name, role, language_code)
      values (${cityId}, ${tg}::bigint, ${name}, 'driver'::user_role, 'ar') returning id`,
  );
  const driver = await one(
    await sql<{ id: string }[]>`
      insert into drivers (city_id, user_id, verification_status)
      values (${cityId}, ${user.id}, 'verified'::verification_status) returning id`,
  );
  const r = (
    await one(
      await sql<{ r: Json }[]>`select referral_ensure_driver_marketer(${driver.id}::uuid) as r`,
    )
  ).r;
  expect(r.ok).toBe(true);
  return {
    id: String(r.marketer_id),
    code: String(r.code),
    tg,
    driverId: driver.id,
    userId: user.id,
  };
}

interface Referred {
  readonly userId: string;
  readonly kind: "driver" | "customer";
  readonly riderId: string | null;
  readonly driverId: string | null;
  readonly tg: string;
}

async function referUser(
  code: string,
  kind: "driver" | "customer",
  tgOverride?: string,
): Promise<Referred> {
  const tg = tgOverride ?? nextTg();
  const channel = kind === "driver" ? "bot_driver" : "bot_rider";
  await sql`select referral_record_start(${tg}::bigint, ${code}::text, ${channel}::referral_channel)`;
  const existing = await sql<
    { id: string }[]
  >`select id from users where telegram_id = ${tg}::bigint`;
  const user =
    existing[0] ??
    (await one(
      await sql<{ id: string }[]>`
        insert into users (city_id, telegram_id, full_name, role, language_code)
        values (${cityId}, ${tg}::bigint, ${kind === "driver" ? "سائق محال" : "عميل محال"},
                ${kind === "driver" ? "driver" : "rider"}::user_role, 'ar') returning id`,
    ));
  let riderId: string | null = null;
  let driverId: string | null = null;
  if (kind === "customer") {
    riderId = (
      await one(
        await sql<{ id: string }[]>`
          insert into riders (city_id, user_id) values (${cityId}, ${user.id}) returning id`,
      )
    ).id;
  } else {
    driverId = (
      await one(
        await sql<{ id: string }[]>`
          insert into drivers (city_id, user_id, verification_status)
          values (${cityId}, ${user.id}, 'verified'::verification_status) returning id`,
      )
    ).id;
  }
  const bound = (
    await one(
      await sql<{ r: Json }[]>`
        select referral_bind_user(${tg}::bigint, ${user.id}::uuid, ${kind}::text,
                                  ${channel}::referral_channel) as r`,
    )
  ).r;
  expect(bound.bound).toBe(true);
  return { userId: user.id, kind, riderId, driverId, tg };
}

async function insertCompletedOrder(riderId: string, driverId: string): Promise<string> {
  const row = await one(
    await sql<{ id: string }[]>`
      insert into orders (city_id, rider_id, service, status, pickup, assigned_driver_id,
                          idempotency_key, completed_at)
      values (${cityId}, ${riderId}, 'transport'::service_type, 'completed'::order_status,
              st_setsrid(st_makepoint(39.17, 21.54), 4326)::geography, ${driverId},
              ${`wr48:${crypto.randomUUID()}`}, now())
      returning id`,
  );
  return row.id;
}

async function recordCompleted(orderId: string): Promise<Json> {
  return (
    await one(
      await sql<{ r: Json }[]>`select referral_record_completed_order(${orderId}::uuid) as r`,
    )
  ).r;
}

/** طلبٌ مكتملٌ للمستخدمِ المحالِ (عميلاً أو سائقاً) معَ طرفٍ خدميٍّ غيرِ محال. */
async function completeOne(user: Referred): Promise<string> {
  const orderId =
    user.kind === "customer"
      ? await insertCompletedOrder(user.riderId as string, serviceDriverId)
      : await insertCompletedOrder(serviceRiderId, user.driverId as string);
  await recordCompleted(orderId);
  return orderId;
}

async function qualify(user: Referred): Promise<void> {
  const needed = user.kind === "driver" ? 5 : 3;
  for (let i = 0; i < needed; i += 1) await completeOne(user);
}

async function bringQualified(
  code: string,
  drivers: number,
  customers: number,
): Promise<Referred[]> {
  const out: Referred[] = [];
  for (let i = 0; i < drivers; i += 1) {
    const u = await referUser(code, "driver");
    await qualify(u);
    out.push(u);
  }
  for (let i = 0; i < customers; i += 1) {
    const u = await referUser(code, "customer");
    await qualify(u);
    out.push(u);
  }
  return out;
}

interface LedgerRow {
  id: string;
  kind: string;
  status: string;
  amount: number;
  attribution_id: string | null;
  recruitment_id: string | null;
  recruit_marketer_id: string | null;
  recruit_qualified_drivers: number | null;
  recruit_qualified_customers: number | null;
  recruit_qualified_total: number | null;
  recruit_threshold_reached_at: Date | null;
  rule_ref: string | null;
  eligible_at: Date;
  payout_id: string | null;
}

async function ledger(marketerId: string, kind?: string): Promise<LedgerRow[]> {
  const rows = await sql<LedgerRow[]>`
    select id, kind::text as kind, status::text as status, amount::float8 as amount,
           attribution_id, recruitment_id, recruit_marketer_id, recruit_qualified_drivers,
           recruit_qualified_customers, recruit_qualified_total, recruit_threshold_reached_at,
           rule_ref, eligible_at, payout_id
      from commission_ledger
     where marketer_id = ${marketerId}::uuid
       ${kind === undefined ? sql`` : sql`and kind = ${kind}::commission_kind`}
     order by created_at`;
  return [...rows];
}

async function bonuses(recruiterId: string): Promise<LedgerRow[]> {
  return ledger(recruiterId, "marketer_recruitment");
}

async function recruitmentOf(
  recruitId: string,
): Promise<{ id: string; recruiter_marketer_id: string; status: string } | undefined> {
  const rows = await sql<{ id: string; recruiter_marketer_id: string; status: string }[]>`
    select id, recruiter_marketer_id, status::text as status
      from referral_marketer_recruitments
     where recruit_marketer_id = ${recruitId}::uuid and status = 'active'`;
  return rows[0];
}

async function panel(marketerId: string): Promise<Json> {
  return (
    await one(
      await sql<
        { r: Json }[]
      >`select referral_marketer_recruitment_panel(${marketerId}::uuid) as r`,
    )
  ).r;
}

async function cleanup(): Promise<void> {
  const tgRange = sql`between ${TG_MIN}::bigint and ${TG_MAX}::bigint`;
  const marketers = sql`(select id from referral_marketers where telegram_id ${tgRange})`;
  await sql`delete from referral_audit_log where entity_id in
              (select id::text from commission_ledger where marketer_id in ${marketers})
              or entity_id in (select id::text from referral_marketers where telegram_id ${tgRange})
              or entity_id in (select id::text from referral_marketer_recruitments
                                where recruit_marketer_id in ${marketers})`;
  await sql`delete from subscription_wallet_entries where driver_id in
              (select d.id from drivers d join users u on u.id = d.user_id where u.telegram_id ${tgRange})`;
  await sql`delete from subscription_wallets where driver_id in
              (select d.id from drivers d join users u on u.id = d.user_id where u.telegram_id ${tgRange})`;
  await sql`delete from commission_ledger where marketer_id in ${marketers}`;
  await sql`delete from commission_payouts where marketer_id in ${marketers}`;
  await sql`delete from referral_marketer_recruitments where recruit_marketer_id in ${marketers}
              or recruiter_marketer_id in ${marketers}`;
  await sql`delete from referral_attributions where marketer_id in ${marketers}`;
  await sql`delete from referral_visits where telegram_id ${tgRange}`;
  await sql`delete from referral_codes where marketer_id in ${marketers}`;
  await sql`delete from referral_marketers where telegram_id ${tgRange}`;
  await sql`delete from orders where idempotency_key like 'wr48:%'`;
  await sql`delete from riders where user_id in (select id from users where telegram_id ${tgRange})`;
  await sql`delete from drivers where user_id in (select id from users where telegram_id ${tgRange})`;
  await sql`delete from users where telegram_id ${tgRange}`;
}

describeIf("WR-48 · استقطابُ المسوّقينَ على المنظومةِ المركزيّة", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string, max: 8 });
    cityHandle = await ensureActiveCity(sql);
    cityId = cityHandle.cityId;
    await cleanup();
    // طرفانِ خدميّانِ غيرُ مُحالَينِ: سائقٌ يخدمُ العملاءَ المحالينَ وراكبٌ يركبُ معَ السائقينَ المحالين.
    const su = await one(
      await sql<{ id: string }[]>`
        insert into users (city_id, telegram_id, full_name, role, language_code)
        values (${cityId}, ${nextTg()}::bigint, 'سائق خدمة', 'driver'::user_role, 'ar') returning id`,
    );
    serviceDriverId = (
      await one(
        await sql<{ id: string }[]>`
          insert into drivers (city_id, user_id, verification_status)
          values (${cityId}, ${su.id}, 'verified'::verification_status) returning id`,
      )
    ).id;
    const ru = await one(
      await sql<{ id: string }[]>`
        insert into users (city_id, telegram_id, full_name, role, language_code)
        values (${cityId}, ${nextTg()}::bigint, 'راكب خدمة', 'rider'::user_role, 'ar') returning id`,
    );
    serviceRiderId = (
      await one(
        await sql<{ id: string }[]>`
          insert into riders (city_id, user_id) values (${cityId}, ${ru.id}) returning id`,
      )
    ).id;
  });

  afterAll(async () => {
    await cleanup();
    await restoreCityBaseline(sql, cityHandle);
    await sql.end();
  });

  it("الإعداداتُ: النصابُ ١٠ والمكافأةُ ١٠٠ — وإعداداتُ WR-45 كما هيَ (٥ · ٣ · ١٠ · ١٠ · ٦ · ٤)", async () => {
    const rows = await sql<{ key: string; v: number }[]>`
      select key, (value #>> '{}')::numeric::float8 as v from platform_settings
       where city_id = ${cityId}::uuid and key in (
         'referral_recruit_required_qualified', 'referral_recruit_reward',
         'referral_driver_required_orders', 'referral_customer_required_orders',
         'referral_driver_qualification_reward', 'referral_customer_qualification_reward',
         'referral_payout_hold_months_driver', 'referral_payout_hold_months_independent')`;
    const map = Object.fromEntries(rows.map((r) => [r.key, Number(r.v)]));
    expect(map).toEqual({
      referral_recruit_required_qualified: 10,
      referral_recruit_reward: 100,
      referral_driver_required_orders: 5,
      referral_customer_required_orders: 3,
      referral_driver_qualification_reward: 10,
      referral_customer_qualification_reward: 10,
      referral_payout_hold_months_driver: 6,
      referral_payout_hold_months_independent: 4,
    });
  });

  it("١) محمد يستقطب ١٠ سائقين مؤهَّلين ← أحمد ١٠٠ مرّةً، ومحمد ١٠×١٠ مباشرة", async () => {
    const ahmed = await independent("أحمد المسوق");
    const mohammed = await independent("محمد المسوق", ahmed.code);
    const rec = await recruitmentOf(mohammed.id);
    expect(rec?.recruiter_marketer_id).toBe(ahmed.id);

    await bringQualified(mohammed.code, 10, 0);
    const b = await bonuses(ahmed.id);
    expect(b.length).toBe(1);
    expect(b[0]?.amount).toBe(100);
    expect(b[0]?.status).toBe("pending");
    expect(b[0]?.attribution_id).toBeNull();
    expect(b[0]?.recruitment_id).toBe(rec?.id ?? "");
    expect(b[0]?.recruit_marketer_id).toBe(mohammed.id);
    expect([b[0]?.recruit_qualified_drivers, b[0]?.recruit_qualified_customers]).toEqual([10, 0]);
    expect(b[0]?.recruit_qualified_total).toBe(10);
    expect(b[0]?.recruit_threshold_reached_at).not.toBeNull();
    expect(b[0]?.rule_ref).toContain("referral_recruit_reward=100");
    // صاحبُ الدعوةِ مستقلٌّ ← أجلُ الصرفِ ٤ أشهرٍ (الإعدادُ القائمُ لا جديد).
    const months = ((b[0]?.eligible_at.getTime() ?? 0) - Date.now()) / (1000 * 60 * 60 * 24 * 30.4);
    expect(months).toBeGreaterThan(3.8);
    expect(months).toBeLessThan(4.2);

    const direct = await ledger(mohammed.id);
    expect(direct.length).toBe(10);
    expect(direct.every((l) => l.kind === "driver_qualification" && l.amount === 10)).toBe(true);
    // أحمد لا يأخذُ من مكافآتِ محمد المباشرةِ شيئاً ولا مكافأةَ أخرى.
    expect((await ledger(ahmed.id)).length).toBe(1);
  });

  it("٢) ١٠ عملاء مؤهَّلين ← ١٠٠ لصاحبِ الدعوة", async () => {
    const a = await independent("أحمد اثنين");
    const m = await independent("محمد اثنين", a.code);
    await bringQualified(m.code, 0, 10);
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    expect([b[0]?.recruit_qualified_drivers, b[0]?.recruit_qualified_customers]).toEqual([0, 10]);
    expect((await ledger(m.id, "customer_qualification")).length).toBe(10);
  });

  it("٣) ٦ سائقين + ٤ عملاء ← ١٠٠", async () => {
    const a = await independent("أحمد ثلاثة");
    const m = await independent("محمد ثلاثة", a.code);
    await bringQualified(m.code, 6, 4);
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    expect([b[0]?.recruit_qualified_drivers, b[0]?.recruit_qualified_customers]).toEqual([6, 4]);
  });

  it("٤ و٥ و٦) ٩ فقط ← لا مكافأة · العاشرُ ← تُنشأ · الحادي عشرَ ← لا ثانية", async () => {
    const a = await independent("أحمد أربعة");
    const m = await independent("محمد أربعة", a.code);
    await bringQualified(m.code, 5, 4);
    expect((await bonuses(a.id)).length).toBe(0);
    const p9 = await panel(a.id);
    expect((p9.stats as Json).in_progress).toBe(1);
    const item9 = (p9.items as Json[])[0];
    expect(item9?.qualified_total).toBe(9);
    expect(item9?.progress).toBe("in_progress");
    expect(item9?.reward_status).toBeNull();

    // العاشرُ: مستخدمٌ في منتصفِ نصابِه — المكافأةُ تظهرُ عندَ آخرِ طلبٍ مكتملٍ تحديداً.
    const tenth = await referUser(m.code, "customer");
    await completeOne(tenth);
    await completeOne(tenth);
    expect((await bonuses(a.id)).length).toBe(0);
    await completeOne(tenth);
    expect((await bonuses(a.id)).length).toBe(1);

    await bringQualified(m.code, 1, 0);
    expect((await bonuses(a.id)).length).toBe(1);
    const p11 = await panel(a.id);
    const item = (p11.items as Json[])[0];
    expect(item?.qualified_total).toBe(11);
    expect(item?.progress).toBe("completed");
    expect(item?.reward_status).toBe("pending");
    // الخصوصيّة: الاسمُ الأوّلُ ورمزُ الشريكِ فقط.
    expect(item?.display_name).toBe("محمد");
    expect(item?.partner_code).toBe(m.code);
    expect(Object.keys(item ?? {}).sort()).toEqual(
      [
        "display_name",
        "joined_at",
        "partner_code",
        "progress",
        "qualified_customers",
        "qualified_drivers",
        "qualified_total",
        "recruit_active",
        "required",
        "reward_status",
      ].sort(),
    );
  });

  it("٧) أحمد يستقطب مسوّقَين كلٌّ يُكمل ١٠ ← مكافأتان مستقلّتان (واحدةٌ لكلِّ علاقة)", async () => {
    const a = await independent("أحمد سبعة");
    const m = await independent("محمد سبعة", a.code);
    const k = await independent("خالد سبعة", a.code);
    await bringQualified(m.code, 0, 10);
    await bringQualified(k.code, 10, 0);
    const b = await bonuses(a.id);
    expect(b.length).toBe(2);
    expect(new Set(b.map((x) => x.recruitment_id)).size).toBe(2);
    const p = await panel(a.id);
    expect((p.stats as Json).completed).toBe(2);
    expect((p.rewards as Json).due_count).toBe(2);
    expect(Number((p.rewards as Json).due_amount)).toBe(200);
  });

  it("٨) صاحبُ الدعوةِ سائقٌ شريك ← أجلُ ٦ أشهرٍ والمكافأةُ تُضافُ لرصيدِ اشتراكِه بالطريقةِ القائمة", async () => {
    const a = await driverMarketer("أحمد الكابتن");
    const m = await independent("محمد ثمانية", a.code);
    await bringQualified(m.code, 0, 10);
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    const months = ((b[0]?.eligible_at.getTime() ?? 0) - Date.now()) / (1000 * 60 * 60 * 24 * 30.4);
    expect(months).toBeGreaterThan(5.8);
    await sql`select referral_decide_commission(${b[0]?.id ?? ""}::uuid, 'approved', 'test-admin', null)`;
    const conv = (
      await one(
        await sql<
          { r: Json }[]
        >`select referral_convert_commission_to_credit(${a.id}::uuid, 'test-admin') as r`,
      )
    ).r;
    expect(conv.converted).toBe(true);
    expect(Number(conv.amount)).toBe(100);
    const entries = await sql<
      { amount_minor: number; entry_kind: string; idempotency_key: string }[]
    >`
      select amount_minor, entry_kind, idempotency_key from subscription_wallet_entries
       where driver_id = ${a.driverId}::uuid`;
    expect(entries.length).toBe(1);
    expect(entries[0]?.entry_kind).toBe("referral_reward");
    expect(Number(entries[0]?.amount_minor)).toBe(10000);
    expect(entries[0]?.idempotency_key).toBe(`referral:${b[0]?.id}`);
    expect((await bonuses(a.id))[0]?.status).toBe("paid");
    // تكرارُ الاستبدالِ لا يضاعفُ الرصيد.
    await sql`select referral_convert_commission_to_credit(${a.id}::uuid, 'test-admin')`;
    const again =
      await sql`select 1 from subscription_wallet_entries where driver_id = ${a.driverId}::uuid`;
    expect(again.length).toBe(1);
  });

  it("٩) صاحبُ الدعوةِ مستقلّ ← سجلُّ عمولاتِه وسياسةُ الصرفِ القائمةُ (لا صرفَ قبلَ الأجل)", async () => {
    const a = await independent("أحمد تسعة");
    const m = await independent("محمد تسعة", a.code);
    await bringQualified(m.code, 3, 7);
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    await sql`select referral_decide_commission(${b[0]?.id ?? ""}::uuid, 'approved', 'test-admin', null)`;
    const early = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_pay_commissions(${a.id}::uuid, array[${b[0]?.id ?? ""}::uuid],
                 'manual_transfer', 'اختبار', 'test-admin') as r`,
      )
    ).r;
    expect(early.error).toBe("NOT_YET_ELIGIBLE");
    // المستقلُّ لا يُستبدلُ برصيدِ اشتراك.
    const conv = (
      await one(
        await sql<
          { r: Json }[]
        >`select referral_convert_commission_to_credit(${a.id}::uuid, 'x') as r`,
      )
    ).r;
    expect(conv.error).toBe("NOT_A_DRIVER_PARTNER");
    expect((await bonuses(a.id))[0]?.status).toBe("approved");
  });

  it("١٠) المسوّقُ المستقطَبُ يحتفظُ بمكافآتِه المباشرةِ كاملةً ولا تختلطُ في الملخّص", async () => {
    const a = await independent("أحمد عشرة");
    const m = await independent("محمد عشرة", a.code);
    await bringQualified(m.code, 4, 6);
    const mSummary = (
      await one(await sql<{ r: Json }[]>`select referral_marketer_summary(${m.id}::uuid) as r`)
    ).r;
    expect(Number((mSummary.ledger as Json).pending)).toBe(100); // ١٠ × ١٠ مباشرة
    expect(Number((mSummary.recruitment_ledger as Json).pending)).toBe(0);
    const aSummary = (
      await one(await sql<{ r: Json }[]>`select referral_marketer_summary(${a.id}::uuid) as r`)
    ).r;
    expect(Number((aSummary.ledger as Json).pending)).toBe(0);
    expect(Number((aSummary.recruitment_ledger as Json).pending)).toBe(100);
    // زياراتُ رابطِ المسوّقينَ لا تُعدُّ في زياراتِ روابطِ السائقينَ والعملاء.
    expect(Number((aSummary.visits as Json).total)).toBe(0);
  });

  it("١١) مكافأةٌ واحدةٌ فقط مهما أُعيدَ التقييم", async () => {
    const a = await independent("أحمد أحد عشر");
    const m = await independent("محمد أحد عشر", a.code);
    await bringQualified(m.code, 10, 0);
    for (let i = 0; i < 5; i += 1) {
      await sql`select referral_evaluate_recruitment(${m.id}::uuid, 'test')`;
    }
    expect((await bonuses(a.id)).length).toBe(1);
  });

  it("١٢) لا مستوياتٍ أبعد: خالد (مستقطَبُ محمد) يُكمل ١٠ ← محمد وحدَه، وأحمد لا شيء", async () => {
    const a = await independent("أحمد اثنا عشر");
    const m = await independent("محمد اثنا عشر", a.code);
    const k = await independent("خالد اثنا عشر", m.code);
    await bringQualified(k.code, 0, 10);
    expect((await bonuses(m.id)).length).toBe(1);
    expect((await bonuses(a.id)).length).toBe(0);
    expect((await ledger(a.id)).length).toBe(0);
  });

  it("١٣) إعادةُ إرسالِ أحداثِ الاكتمالِ نفسِها لا تزيدُ العدَّ ولا الدفتر", async () => {
    const a = await independent("أحمد ثلاثة عشر");
    const m = await independent("محمد ثلاثة عشر", a.code);
    const users = await bringQualified(m.code, 0, 9);
    const last = await referUser(m.code, "customer");
    const orders: string[] = [];
    for (let i = 0; i < 3; i += 1) orders.push(await completeOne(last));
    expect(users.length).toBe(9);
    for (let round = 0; round < 3; round += 1) {
      for (const o of orders) await recordCompleted(o);
    }
    expect((await bonuses(a.id)).length).toBe(1);
    expect((await ledger(m.id)).length).toBe(10);
    const ev =
      await sql`select 1 from referral_order_events where order_id = any(${orders}::uuid[])`;
    expect(ev.length).toBe(3);
  });

  it("١٤) حدثانِ متزامنانِ يُكمِلُ كلٌّ منهما «العاشرَ» ← مكافأةٌ واحدة", async () => {
    for (let trial = 0; trial < 3; trial += 1) {
      const a = await independent(`أحمد تزامن ${trial}`);
      const m = await independent(`محمد تزامن ${trial}`, a.code);
      await bringQualified(m.code, 0, 8);
      // مستخدمانِ ينقصُ كلّاً منهما طلبٌ واحدٌ: اكتمالُهما معاً يُعطي التاسعَ والعاشرَ والحادي عشرَ.
      const pending: Referred[] = [];
      for (let i = 0; i < 3; i += 1) {
        const u = await referUser(m.code, "customer");
        await completeOne(u);
        await completeOne(u);
        pending.push(u);
      }
      const orders = await Promise.all(
        pending.map((u) => insertCompletedOrder(u.riderId as string, serviceDriverId)),
      );
      // كلُّ طلبٍ يُرسَلُ مرّتَينِ متزامنتَينِ أيضاً (تكرارُ الحدثِ نفسِه في سباق).
      const results = await Promise.allSettled(
        [...orders, ...orders].map((o) => recordCompleted(o)),
      );
      expect(results.every((r) => r.status === "fulfilled")).toBe(true);
      const b = await bonuses(a.id);
      expect(b.length).toBe(1);
      expect(b[0]?.recruit_qualified_total).toBeGreaterThanOrEqual(10);
      expect((await ledger(m.id)).length).toBe(11);
    }
  });

  it("١٥) مسوّقٌ موجودٌ مسبقاً يفتحُ رابطَ مسوّقٍ آخرَ ← لا علاقةَ ولا مكافأة", async () => {
    const a = await independent("أحمد خمسة عشر");
    const old = await independent("قديم خمسة عشر");
    const start = await recruitStart(old.tg, a.code);
    expect(start.already_marketer).toBe(true);
    const again = await registerIndependent(old.tg, "قديم خمسة عشر");
    expect(again.created).toBe(false);
    expect(await recruitmentOf(old.id)).toBeUndefined();
    // وسائقٌ قائمٌ (له سجلُّ مسوّقٍ) لا يُستقطَب.
    const driver = await driverMarketer("سائق قائم خمسة عشر");
    await recruitStart(driver.tg, a.code);
    await sql`select referral_ensure_driver_marketer(${driver.driverId}::uuid)`;
    expect(await recruitmentOf(driver.id)).toBeUndefined();
  });

  it("١٦) محاولةُ تغييرِ صاحبِ الدعوة: First-Touch يثبُت، والتغييرُ إداريٌّ بسببٍ وتدقيقٍ ويعكسُ غيرَ المصروف", async () => {
    const a = await independent("أحمد ستة عشر");
    const b = await independent("بدر ستة عشر");
    const tg = nextTg();
    await recruitStart(tg, a.code);
    await new Promise((r) => setTimeout(r, 20));
    await recruitStart(tg, b.code);
    const reg = await registerIndependent(tg, "محمد ستة عشر");
    const mId = String(reg.marketer_id);
    expect((await recruitmentOf(mId))?.recruiter_marketer_id).toBe(a.id);
    // فتحُ رابطِ بدرٍ بعدَ التسجيلِ لا يغيّرُ شيئاً.
    await recruitStart(tg, b.code);
    await registerIndependent(tg, "محمد ستة عشر");
    expect((await recruitmentOf(mId))?.recruiter_marketer_id).toBe(a.id);

    await bringQualified(String(reg.code), 0, 10);
    expect((await bonuses(a.id)).length).toBe(1);

    const noReason = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_reassign_recruitment(${mId}::uuid, ${b.id}::uuid, '', 'test-admin') as r`,
      )
    ).r;
    expect(noReason.error).toBe("REASON_REQUIRED");
    const moved = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_reassign_recruitment(${mId}::uuid, ${b.id}::uuid,
                 'دليل على دعوة بدر', 'test-admin') as r`,
      )
    ).r;
    expect(moved.ok).toBe(true);
    expect((await bonuses(a.id))[0]?.status).toBe("reversed");
    expect((await bonuses(b.id)).length).toBe(1);
    const history = await sql<{ status: string }[]>`
      select status::text as status from referral_marketer_recruitments
       where recruit_marketer_id = ${mId}::uuid order by created_at`;
    expect(history.map((h) => h.status)).toEqual(["reassigned", "active"]);
    const audit = await sql<{ actor: string; reason: string; created_at: Date }[]>`
      select actor, reason, created_at from referral_audit_log
       where action = 'reassign_recruitment' and details ->> 'recruit_marketer_id' = ${mId}`;
    expect(audit.length).toBe(1);
    expect(audit[0]?.actor).toBe("test-admin");
    expect(audit[0]?.reason).toBe("دليل على دعوة بدر");
  });

  it("١٧) تكرارُ تسجيلِ المسوّقِ نفسِه ← مسوّقٌ واحدٌ وعلاقةٌ واحدة", async () => {
    const a = await independent("أحمد سبعة عشر");
    const tg = nextTg();
    await recruitStart(tg, a.code);
    for (let i = 0; i < 3; i += 1) await recruitStart(tg, a.code);
    const results = await Promise.all([
      registerIndependent(tg, "محمد سبعة عشر"),
      registerIndependent(tg, "محمد سبعة عشر"),
    ]).catch(async () => [await registerIndependent(tg, "محمد سبعة عشر")]);
    expect(results.some((r) => r.ok === true)).toBe(true);
    const ms = await sql`select 1 from referral_marketers where telegram_id = ${tg}::bigint`;
    expect(ms.length).toBe(1);
    const rs = await sql`select 1 from referral_marketer_recruitments r
                           join referral_marketers m on m.id = r.recruit_marketer_id
                          where m.telegram_id = ${tg}::bigint`;
    expect(rs.length).toBe(1);
    // تكرارُ /start في ٢٤ ساعةً صفٌّ واحد.
    const visits =
      await sql`select 1 from referral_visits where telegram_id = ${tg}::bigint and target = 'marketer'`;
    expect(visits.length).toBe(1);
  });

  it("١٨) مكافأةٌ ثانيةٌ مدرجةٌ يدويّاً للعلاقةِ نفسِها ← يرفضُها القيدُ الفريد", async () => {
    const a = await independent("أحمد ثمانية عشر");
    const m = await independent("محمد ثمانية عشر", a.code);
    await bringQualified(m.code, 10, 0);
    const rec = await recruitmentOf(m.id);
    let failed = false;
    try {
      await sql`
        insert into commission_ledger (city_id, marketer_id, kind, amount, recruitment_id, recruit_marketer_id)
        values (${cityId}::uuid, ${a.id}::uuid, 'marketer_recruitment', 100,
                ${rec?.id ?? ""}::uuid, ${m.id}::uuid)`;
    } catch (error) {
      failed = String((error as { code?: string }).code) === "23505";
    }
    expect(failed).toBe(true);
    // وصفٌّ بلا مرجعِ علاقةٍ يرفضُه قيدُ المصدر.
    let checkFailed = false;
    try {
      await sql`
        insert into commission_ledger (city_id, marketer_id, kind, amount)
        values (${cityId}::uuid, ${a.id}::uuid, 'marketer_recruitment', 100)`;
    } catch (error) {
      checkFailed = String((error as { code?: string }).code) === "23514";
    }
    expect(checkFailed).toBe(true);
    expect((await bonuses(a.id)).length).toBe(1);
  });

  it("١٩) تعليقُ مسوّقٍ مشتبهٍ بهِ ← المكافأةُ تُعلَّقُ للمراجعةِ ولا تُدفع", async () => {
    const a = await independent("أحمد تسعة عشر");
    const m = await independent("محمد تسعة عشر", a.code);
    await bringQualified(m.code, 0, 9);
    const tenth = await referUser(m.code, "customer");
    await completeOne(tenth);
    await completeOne(tenth);
    const s = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_set_marketer_status(${m.id}::uuid, 'suspended', 'نشاط مريب', 'test-admin') as r`,
      )
    ).r;
    expect(s.changed).toBe(true);
    // مكافآتُ محمد المباشرةُ المعلّقةُ صارت تحتَ المراجعة.
    expect((await ledger(m.id)).every((l) => l.status === "under_review")).toBe(true);
    await completeOne(tenth);
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    expect(b[0]?.status).toBe("under_review");
    const held = await sql`select 1 from referral_audit_log
                             where action = 'recruitment_bonus_held' and entity_id = ${b[0]?.id ?? ""}`;
    expect(held.length).toBe(1);
    const susp = await sql`select 1 from referral_audit_log
                             where action = 'suspend_marketer' and entity_id = ${m.id}`;
    expect(susp.length).toBe(1);
  });

  it("٢٠) عكسُ عمليّةٍ مؤهِّلة (رفضُ تأهّلٍ احتياليٍّ) ← العدُّ ٩ والمكافأةُ تُعكسُ بلا حذف", async () => {
    const a = await independent("أحمد عشرون");
    const m = await independent("محمد عشرون", a.code);
    await bringQualified(m.code, 5, 5);
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    const direct = await ledger(m.id, "customer_qualification");
    const res = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_decide_commission(${direct[0]?.id ?? ""}::uuid, 'rejected', 'test-admin',
                 'طلبات وهمية') as r`,
      )
    ).r;
    expect(res.ok).toBe(true);
    const after = await bonuses(a.id);
    expect(after.length).toBe(1); // لا حذف — التاريخُ باقٍ
    expect(after[0]?.status).toBe("reversed");
    const counts = (
      await one(
        await sql<{ r: Json }[]>`select referral_recruit_qualified_counts(${m.id}::uuid) as r`,
      )
    ).r;
    expect(counts.total).toBe(9);
    const audit = await sql`select 1 from referral_audit_log
                              where action = 'recruitment_bonus_reversed' and entity_id = ${after[0]?.id ?? ""}`;
    expect(audit.length).toBe(1);
    // تأهّلُ مستخدمٍ جديدٍ حقيقيٍّ يعيدُ الاستحقاقَ بمكافأةٍ واحدةٍ حيّةٍ فقط.
    await bringQualified(m.code, 1, 0);
    const final = await bonuses(a.id);
    expect(final.filter((x) => x.status !== "reversed").length).toBe(1);
  });

  it("احتيالٌ: الاستقطابُ الذاتيُّ لا يُثبَّت، والهاتفُ المطابقُ يعلّقُ المكافأة", async () => {
    const a = await independent("أحمد ذاتي", undefined, "+966500048001");
    const self = await recruitStart(a.tg, a.code);
    expect(self.self).toBe(true);
    const bound = (
      await one(await sql<{ r: Json }[]>`select referral_bind_recruitment(${a.id}::uuid) as r`)
    ).r;
    expect(bound.bound).toBe(false);
    // حسابٌ ثانٍ بالهاتفِ نفسِه.
    const twin = await independent("حساب ثان", a.code, "+966500048001");
    const flags = await sql<{ flags: string[] }[]>`
      select flags from referral_marketer_recruitments where recruit_marketer_id = ${twin.id}::uuid`;
    expect(flags[0]?.flags).toContain("SAME_PHONE_AS_RECRUITER");
    await bringQualified(twin.code, 0, 10);
    const b = await bonuses(a.id);
    expect(b[0]?.status).toBe("under_review");
  });

  it("احتيالٌ: صاحبُ الدعوةِ نفسُه بينَ مؤهَّلي المستقطَبِ ← تعليقٌ للمراجعة (والشخصُ بدورَينِ يُعدُّ مرّة)", async () => {
    const a = await driverMarketer("أحمد مزدوج");
    const m = await independent("محمد مزدوج", a.code);
    await bringQualified(m.code, 0, 9);
    // صاحبُ الدعوةِ يُحالُ عميلاً عبرَ رابطِ محمد (بالهويّةِ نفسِها).
    await sql`select referral_record_start(${a.tg}::bigint, ${m.code}::text, 'bot_rider'::referral_channel)`;
    const rider = await one(
      await sql<
        { id: string }[]
      >`insert into riders (city_id, user_id) values (${cityId}, ${a.userId}) returning id`,
    );
    const bound = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_bind_user(${a.tg}::bigint, ${a.userId}::uuid, 'customer', 'bot_rider'::referral_channel) as r`,
      )
    ).r;
    expect(bound.bound).toBe(true);
    for (let i = 0; i < 3; i += 1) {
      await recordCompleted(await insertCompletedOrder(rider.id, serviceDriverId));
    }
    const b = await bonuses(a.id);
    expect(b.length).toBe(1);
    expect(b[0]?.status).toBe("under_review");
    // محاولةُ ربطِ الشخصِ نفسِه مرّةً ثانيةً (دورُ سائقٍ) لا تُنشئُ إسناداً ثانياً.
    const second = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_bind_user(${a.tg}::bigint, ${a.userId}::uuid, 'driver', 'bot_driver'::referral_channel) as r`,
      )
    ).r;
    expect(second.bound).toBe(false);
  });

  it("عدمُ تأثّرِ الإحالاتِ الحاليّة: إسنادُ مستخدمٍ نهائيٍّ لا يقرأُ زيارةَ رابطِ المسوّقين", async () => {
    const a = await independent("أحمد فصل");
    const tg = nextTg();
    await recruitStart(tg, a.code); // رابطُ مسوّقينَ فقط
    const user = await one(
      await sql<{ id: string }[]>`
        insert into users (city_id, telegram_id, full_name, role, language_code)
        values (${cityId}, ${tg}::bigint, 'عميل', 'rider'::user_role, 'ar') returning id`,
    );
    const bound = (
      await one(
        await sql<{ r: Json }[]>`
          select referral_bind_user(${tg}::bigint, ${user.id}::uuid, 'customer', 'bot_rider'::referral_channel) as r`,
      )
    ).r;
    expect(bound.bound).toBe(false);
    expect(bound.reason).toBe("NO_PENDING_REFERRAL");
  });

  it("سائقٌ جديدٌ دعاهُ مسوّقٌ يصيرُ مستقطَباً عندَ إنشاءِ سجلِّه — بلا هويّةٍ مكرّرة", async () => {
    const a = await independent("أحمد سائق جديد");
    const d = await driverMarketer("سائق مدعو", a.code);
    expect((await recruitmentOf(d.id))?.recruiter_marketer_id).toBe(a.id);
    const ms = await sql`select 1 from referral_marketers where telegram_id = ${d.tg}::bigint`;
    expect(ms.length).toBe(1);
  });

  it("لوحةُ صاحبِ الدعوة: فتحوا الرابط · سجّلوا · بدأوا · بلا مؤهَّلين", async () => {
    const a = await independent("أحمد لوحة");
    await recruitStart(nextTg(), a.code); // فتحَ ولم يسجّل
    const m1 = await independent("محمد لوحة", a.code); // سجّلَ بلا نشاط
    const m2 = await independent("سالم لوحة", a.code);
    await referUser(m2.code, "customer"); // بدأَ التسويقَ بلا مؤهَّل
    const p = await panel(a.id);
    expect(p.opened).toBe(3);
    expect(p.required).toBe(10);
    expect(Number(p.reward)).toBe(100);
    const stats = p.stats as Json;
    expect(stats.registered).toBe(2);
    expect(stats.approved).toBe(2);
    expect(stats.started).toBe(1);
    expect(stats.zero_qualified).toBe(2);
    expect(stats.completed).toBe(0);
    expect(m1.code).not.toBe(m2.code);
  });
});
