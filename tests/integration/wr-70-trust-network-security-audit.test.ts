/**
 * الغرض: تدقيقٌ أمنيٌّ وتفويضيٌّ فعليٌّ لشبكةِ الثقةِ ورحلاتِ الدائرة (`WR-70` · ADR 0332) على قاعدةٍ حقيقيّة —
 * كلُّ مسارٍ قراءةً وكتابةً وتعديلًا وحذفًا وتصديرًا ومحوًا من `WR-64` حتى `WR-69`:
 *   ــ تفويضُ الكائن (IDOR): غريبٌ، وطرفٌ بدورٍ آخر، لا يصلانِ إلى دائرةٍ أو جدولٍ أو يومٍ أو تابعٍ أو طلبٍ لغيرِهما،
 *      والكائنُ لا يتغيّرُ بعدَ المحاولة.
 *   ــ الحالاتُ المشتقّةُ (`VERIFIED_COUNTERPART` · `ACTIVE_ENGAGEMENT` · `CIRCLE_MEMBER`) لا يكتبُها العميل.
 *   ــ الحظرُ في الاتّجاهين: الدوائرُ والتزكياتُ والجداولُ والمشاهدةُ وعروضُ الجولة 0.
 *   ــ سقوطُ الوصولِ فورًا عندَ الخروجِ من الدائرة أو الحظرِ أو سحبِ الموافقة.
 *   ــ No Block Oracle: جوابُ «مَن حظرَني» مطابقٌ لجوابِ الرمزِ المجهولِ في كلِّ مسارٍ يأخذُ رمزًا، والأعدادُ
 *      المعروضةُ تطابقُ القوائمَ المعروضة، والتصديرُ لا يكشفُ مَن حظر.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import type { CityId } from "../../packages/shared/kernel/index.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";
import { seedCapableDriver } from "../support/seed-capable-driver.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
const describeIf = DATABASE_URL === "" ? describe.skip : describe;

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = {
  noura: 991_700_001, // مالكةُ الدائرةِ والجدول
  khalid: 991_700_002, // سائقٌ في دائرتِها
  badr: 991_700_003, // راكبٌ في جدولِها
  dana: 991_700_004, // مشاهدة
  sami: 991_700_005, // عضوٌ ثالث
  mallory: 991_700_006, // غريبٌ له دائرتُه وجدولُه
  omar: 991_700_007, // سائقُ الغريب
} as const;
type Who = keyof typeof TG;
const DRIVERS: readonly Who[] = ["khalid", "omar"];
const PICKUP = "SRID=4326;POINT(39.1728 21.5433)";
const UNKNOWN_CODE = "WSL-ZZZZ-ZZZZ-Z";

let sql: Sql;
let cityId: CityId;
let city: ActiveCityHandle | undefined;
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;
const driverRow = {} as Record<"khalid" | "omar", string>;
const riderRow = {} as Partial<Record<Who, string>>;
let circle = "";
let malloryCircle = "";
const orders: string[] = [];

type Json = Record<string, unknown>;

async function net(who: Who, command: string, args: Json): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`
    select network_command(${ids[who]}::uuid, ${command}, ${JSON.stringify(args)}::text::jsonb) as r`;
  return row?.r ?? {};
}

async function mob(who: Who, command: string, args: Json): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`
    select mobility_command(${ids[who]}::uuid, ${command}, ${JSON.stringify(args)}::text::jsonb) as r`;
  return row?.r ?? {};
}

async function person(who: Who, code: string): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`select network_person(${ids[who]}::uuid, ${code}) as r`;
  return row?.r ?? {};
}

async function circleView(who: Who, circleId: string): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`
    select network_circle(${ids[who]}::uuid, ${circleId}::uuid) as r`;
  return row?.r ?? {};
}

async function overview(who: Who): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`select network_overview(${ids[who]}::uuid) as r`;
  return row?.r ?? {};
}

async function mobilityOverview(who: Who): Promise<Json> {
  const [row] = await sql<{ r: Json }[]>`select mobility_overview(${ids[who]}::uuid) as r`;
  return row?.r ?? {};
}

async function addMember(circleId: string, who: Who) {
  await sql`
    insert into circle_members (circle_id, member_user_id, city_id, status, joined_at)
    values (${circleId}::uuid, ${ids[who]}::uuid, ${cityId}::uuid, 'active', now())
    on conflict (circle_id, member_user_id)
      do update set status = 'active', joined_at = now(), expires_at = null, hidden_from_member = false`;
}

/** حالةٌ نظيفةٌ لكلِّ حالة: لا علاقات، ولا جداولُ قائمة، والأعضاءُ الأربعةُ في دائرةِ نورة. */
async function reset() {
  await sql`update mobility_routines set status = 'ended', ended_reason = 'OWNER'
             where owner_user_id = any(${Object.values(ids)}::uuid[]) and status <> 'ended'`;
  await sql`delete from network_relationships
             where owner_user_id = any(${Object.values(ids)}::uuid[])`;
  await sql`delete from network_endorsements
             where endorser_user_id = any(${Object.values(ids)}::uuid[])`;
  for (const who of ["khalid", "badr", "dana", "sami"] as Who[]) await addMember(circle, who);
  await addMember(malloryCircle, "omar");
}

async function createRoutine(extra: Json = {}): Promise<string> {
  const r = await mob("noura", "routine.create", {
    circle_id: circle,
    label: "مدرسة",
    pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
    dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
    weekdays: 127,
    pickup_time: "05:00",
    window_minutes: 30,
    driver_code: codes.khalid,
    passengers: [{ wasla_code: codes.badr }],
    ...extra,
  });
  if (typeof r.routine_id !== "string") throw new Error(`routine.create: ${JSON.stringify(r)}`);
  return r.routine_id;
}

/** يومُ اليومِ بنافذةٍ تبدأُ بعدَ 20 دقيقةً وحالةٍ معلومة — بذرٌ لا يمرُّ بالمنتج. */
async function seedDay(routineId: string, state: string, owner: Who = "noura"): Promise<string> {
  await mobilityOverview(owner);
  const [row] = await sql<{ id: string }[]>`
    update mobility_routine_days
       set window_start = now() + interval '20 minutes', window_end = now() + interval '50 minutes',
           state = ${state}, present = ${state === "CHECKIN_OPEN" ? true : null}, move_order_id = null
     where routine_id = ${routineId}::uuid
       and service_date = (now() at time zone 'Asia/Riyadh')::date
    returning id`;
  if (row === undefined) throw new Error("لا يومَ لليوم");
  return row.id;
}

async function rider(who: Who): Promise<string> {
  const existing = riderRow[who];
  if (existing !== undefined) return existing;
  const [r] = await sql<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${cityId}::uuid, ${ids[who]}::uuid)
    on conflict (user_id) do update set user_id = excluded.user_id returning id`;
  if (r === undefined) throw new Error("riders");
  riderRow[who] = r.id;
  return r.id;
}

async function insertOrder(who: Who): Promise<string> {
  const riderId = await rider(who);
  const [o] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since)
    values (${cityId}::uuid, ${riderId}::uuid, 'transport', 'searching', ${PICKUP}::geography, 0, now())
    returning id`;
  if (o === undefined) throw new Error("orders");
  orders.push(o.id);
  return o.id;
}

async function snapshot(table: string, id: string): Promise<string> {
  const rows = await sql.unsafe(`select to_jsonb(t) as j from ${table} t where id = $1::uuid`, [
    id,
  ]);
  return JSON.stringify(rows[0]?.j ?? null);
}

async function roundZeroOfferStatus(orderId: string): Promise<string | null> {
  const [row] = await sql<{ status: string }[]>`
    select status::text from order_offers
     where order_id = ${orderId}::uuid and driver_id = ${driverRow.khalid}::uuid and round = 0`;
  return row?.status ?? null;
}

beforeAll(async () => {
  if (DATABASE_URL === "") return;
  sql = createSql({ connectionString: DATABASE_URL });
  city = await ensureActiveCity(sql);
  cityId = city.cityId as CityId;
  for (const who of Object.keys(TG) as Who[]) {
    if (DRIVERS.includes(who)) {
      const driverId = await seedCapableDriver({
        sql,
        cityId,
        service: "transport",
        telegramId: TG[who],
        name: `${who} السائق`,
      });
      driverRow[who as "khalid" | "omar"] = driverId;
      await sql`
        insert into driver_availability (city_id, driver_id, is_available, changed_at)
        values (${cityId}::uuid, ${driverId}::uuid, true, now())
        on conflict (driver_id) do update set is_available = true, changed_at = now()`;
      const [u] = await sql<
        { user_id: string }[]
      >`select user_id from drivers where id = ${driverId}::uuid`;
      ids[who] = u?.user_id ?? "";
    } else {
      const [u] = await sql<{ id: string }[]>`
        insert into users (city_id, role, telegram_id, full_name, language_code)
        values (${cityId}::uuid, 'rider', ${TG[who]}, ${`${who} الراكب`}, 'ar')
        on conflict (telegram_id) do update set city_id = excluded.city_id returning id`;
      ids[who] = u?.id ?? "";
    }
    const [c] = await sql<{ c: string }[]>`
      select wasla_code as c from wasla_identities where user_id = ${ids[who]}::uuid`;
    codes[who] = c?.c ?? "";
  }
  const [c1] = await sql<{ id: string }[]>`
    insert into circles (owner_user_id, city_id, name) values (${ids.noura}::uuid, ${cityId}::uuid, 'العائلة')
    returning id`;
  circle = c1?.id ?? "";
  const [c2] = await sql<{ id: string }[]>`
    insert into circles (owner_user_id, city_id, name) values (${ids.mallory}::uuid, ${cityId}::uuid, 'دائرتي')
    returning id`;
  malloryCircle = c2?.id ?? "";
  await reset();
});

afterAll(async () => {
  if (DATABASE_URL === "") return;
  const everyone = Object.values(ids);
  await sql`delete from trip_status_viewers where viewer_user_id = any(${everyone}::uuid[])
              or routine_id in (select id from mobility_routines where owner_user_id = any(${everyone}::uuid[]))`;
  await sql`delete from mobility_routine_days
             where routine_id in (select id from mobility_routines where owner_user_id = any(${everyone}::uuid[]))`;
  if (orders.length > 0) {
    await sql`delete from notification_outbox where order_id = any(${orders}::uuid[])`;
    await sql`delete from order_offers where order_id = any(${orders}::uuid[])`;
    await sql`delete from orders where id = any(${orders}::uuid[])`;
  }
  await sql`delete from mobility_routine_passengers
             where routine_id in (select id from mobility_routines where owner_user_id = any(${everyone}::uuid[]))`;
  await sql`delete from mobility_routines where owner_user_id = any(${everyone}::uuid[])`;
  await sql`delete from managed_dependents where guardian_user_id = any(${everyone}::uuid[])`;
  await sql`delete from network_endorsements where endorser_user_id = any(${everyone}::uuid[])
              or subject_user_id = any(${everyone}::uuid[])`;
  await sql`delete from network_relationships where owner_user_id = any(${everyone}::uuid[])
              or counterpart_user_id = any(${everyone}::uuid[])`;
  await sql`delete from circle_members where member_user_id = any(${everyone}::uuid[])`;
  await sql`delete from circles where owner_user_id = any(${everyone}::uuid[])`;
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from circle_consent_log where actor_user_id = any(${everyone}::uuid[])
               or subject_user_id = any(${everyone}::uuid[])`;
  });
  for (const d of Object.values(driverRow)) {
    await sql`delete from driver_availability where driver_id = ${d}::uuid`;
    await sql`delete from driver_capabilities where driver_id = ${d}::uuid`;
    await sql`delete from subscriptions where driver_id = ${d}::uuid`;
    await sql`delete from drivers where id = ${d}::uuid`;
  }
  await sql`delete from audit_log where actor_user_id = any(${everyone}::uuid[])`;
  await sql`delete from riders where user_id = any(${everyone}::uuid[])`;
  await sql`delete from wasla_identities where user_id = any(${everyone}::uuid[])`;
  await sql`delete from users where id = any(${everyone}::uuid[])`;
  await restoreCityBaseline(sql, city);
  await sql.end();
});

describeIf("WR-70 — تدقيقُ أمنِ شبكةِ الثقةِ ورحلاتِ الدائرة", () => {
  it("IDOR في الشبكة: الغريبُ لا يقرأُ دائرةَ غيرِه ولا يكتبُ فيها، والدائرةُ لا تتغيّر", async () => {
    await reset();
    const before = await snapshot("circles", circle);
    expect(await circleView("mallory", circle)).toEqual({ found: false });
    for (const command of [
      "circle.delete",
      "circle.respond",
      "circle.leave",
      "circle.notification_policy",
    ]) {
      const args: Json = { circle_id: circle, action: "accept", policy: "none" };
      expect(await net("mallory", command, args)).toEqual({
        ok: false,
        reason: "CIRCLE_NOT_FOUND",
      });
    }
    for (const command of ["circle.invite", "circle.remove_member"]) {
      expect(await net("mallory", command, { circle_id: circle, wasla_code: codes.badr })).toEqual({
        ok: false,
        reason: "CIRCLE_NOT_FOUND",
      });
    }
    // عضوٌ نشطٌ ليسَ مالكًا لا يدعو ولا يطردُ ولا يحذف.
    for (const command of ["circle.invite", "circle.remove_member", "circle.delete"]) {
      expect(await net("sami", command, { circle_id: circle, wasla_code: codes.badr })).toEqual({
        ok: false,
        reason: "CIRCLE_NOT_FOUND",
      });
    }
    expect(await snapshot("circles", circle)).toBe(before);
    const [members] = await sql<{ n: number }[]>`
      select count(*)::int as n from circle_members where circle_id = ${circle}::uuid and status = 'active'`;
    expect(members?.n).toBe(4);
  });

  it("IDOR في الجداول: الغريبُ والسائقُ والراكبُ والمشاهدُ لا يتجاوزونَ أدوارَهم، والكائناتُ لا تتغيّر", async () => {
    await reset();
    const routine = await createRoutine();
    expect(
      await mob("noura", "viewer.grant", { routine_id: routine, wasla_code: codes.dana }),
    ).toEqual({ ok: true });
    const day = await seedDay(routine, "HANDED_OFF_TO_MOVE");
    const dep = await mob("noura", "dependent.add", { first_name: "سارة" });
    const dependent = String(dep.dependent_id);
    const order = await insertOrder("noura");
    const routineBefore = await snapshot("mobility_routines", routine);
    const dayBefore = await snapshot("mobility_routine_days", day);

    const routineCommands = ["routine.pause", "routine.resume", "routine.end"];
    for (const who of ["mallory", "khalid", "badr", "dana", "sami"] as Who[]) {
      for (const command of routineCommands) {
        expect(await mob(who, command, { routine_id: routine })).toEqual({
          ok: false,
          reason: "ROUTINE_NOT_FOUND",
        });
      }
      for (const command of ["viewer.grant", "viewer.revoke"]) {
        expect(await mob(who, command, { routine_id: routine, wasla_code: codes.sami })).toEqual({
          ok: false,
          reason: "ROUTINE_NOT_FOUND",
        });
      }
      expect(await mob(who, "dependent.remove", { dependent_id: dependent })).toEqual({
        ok: false,
        reason: "DEPENDENT_NOT_FOUND",
      });
    }
    // اليوم: الغريبُ والراكبُ والمشاهدُ لا يرونَه أصلًا.
    const dayCommands: [string, Json][] = [
      ["day.checkin", { present: true }],
      ["day.confirm", {}],
      ["day.apologize", { reason: "ظرف" }],
      ["day.link_move_order", { order_id: order }],
      ["day.recover_move_order", {}],
      ["day.complete", {}],
      ["day.cancel", { reason: "ظرف" }],
    ];
    for (const who of ["mallory", "badr", "dana", "sami"] as Who[]) {
      for (const [command, extra] of dayCommands) {
        const r = await mob(who, command, { day_id: day, ...extra });
        expect(r).toEqual({ ok: false, reason: "DAY_NOT_FOUND" });
      }
      const [intent] = await sql<{ r: Json }[]>`
        select mobility_move_intent(${ids[who]}::uuid, ${day}::uuid) as r`;
      expect(intent?.r).toEqual({ ok: false, reason: "DAY_NOT_FOUND" });
    }
    // السائقُ لا يملكُ أفعالَ المالك على اليوم.
    for (const [command, extra] of dayCommands.filter(([c]) =>
      ["day.checkin", "day.link_move_order", "day.recover_move_order", "day.cancel"].includes(c),
    )) {
      expect(await mob("khalid", command, { day_id: day, ...extra })).toEqual({
        ok: false,
        reason: "DAY_NOT_FOUND",
      });
    }
    // الغريبُ لا يُنشئُ جدولًا في دائرةِ غيرِه، ولا يضعُ تابعَ غيرِه راكبًا، ولا يربطُ طلبَ غيرِه.
    expect(
      await mob("mallory", "routine.create", {
        circle_id: circle,
        label: "x",
        pickup: { lat: 21.5, lng: 39.2, label: "a" },
        dropoff: { lat: 21.6, lng: 39.1, label: "b" },
        weekdays: 1,
        pickup_time: "03:00",
        driver_self: true,
        passengers: [{ self: true }],
      }),
    ).toEqual({ ok: false, reason: "CIRCLE_NOT_FOUND" });
    expect(
      await mob("mallory", "routine.create", {
        circle_id: malloryCircle,
        label: "x",
        pickup: { lat: 21.5, lng: 39.2, label: "a" },
        dropoff: { lat: 21.6, lng: 39.1, label: "b" },
        weekdays: 1,
        pickup_time: "03:00",
        driver_code: codes.omar,
        passengers: [{ dependent_id: dependent }],
      }),
    ).toEqual({ ok: false, reason: "PASSENGER_NOT_ELIGIBLE" });
    const malloryRoutine = await mob("mallory", "routine.create", {
      circle_id: malloryCircle,
      label: "x",
      pickup: { lat: 21.5, lng: 39.2, label: "a" },
      dropoff: { lat: 21.6, lng: 39.1, label: "b" },
      weekdays: 127,
      pickup_time: "03:00",
      driver_code: codes.omar,
      passengers: [{ self: true }],
    });
    const malloryDay = await seedDay(
      String(malloryRoutine.routine_id),
      "HANDED_OFF_TO_MOVE",
      "mallory",
    );
    expect(
      await mob("mallory", "day.link_move_order", { day_id: malloryDay, order_id: order }),
    ).toEqual({ ok: false, reason: "ORDER_NOT_FOUND" });
    expect(await mob("mallory", "day.recover_move_order", { day_id: malloryDay })).toEqual({
      ok: false,
      reason: "NO_MOVE_ORDER",
    });

    expect(await snapshot("mobility_routines", routine)).toBe(routineBefore);
    expect(await snapshot("mobility_routine_days", day)).toBe(dayBefore);
    const [still] = await sql<{ n: number }[]>`
      select count(*)::int as n from managed_dependents where id = ${dependent}::uuid`;
    expect(still?.n).toBe(1);
    await mob("noura", "dependent.remove", { dependent_id: dependent });
  });

  it("الحالاتُ المشتقّةُ للخادمِ وحدَه: لا يكتبُها أمرٌ ولا يقبلُها الجدول", async () => {
    await reset();
    for (const state of [
      "VERIFIED_COUNTERPART",
      "ACTIVE_ENGAGEMENT",
      "CIRCLE_MEMBER",
      "verified_counterpart",
      "active_engagement",
      "REQUEST_PENDING",
    ]) {
      expect(await net("badr", "relationship.set", { wasla_code: codes.sami, state })).toEqual({
        ok: false,
        reason: "INVALID",
      });
    }
    const [rows] = await sql<{ n: number }[]>`
      select count(*)::int as n from network_relationships where owner_user_id = ${ids.badr}::uuid`;
    expect(rows?.n).toBe(0);
    // حتى الكتابةُ المباشرةُ في الجدولِ ترفضُ حالةً مشتقّة (قيدُ الحالةِ في القاعدة).
    let rejected = false;
    try {
      await sql`insert into network_relationships (owner_user_id, counterpart_user_id, city_id, state)
          values (${ids.badr}::uuid, ${ids.sami}::uuid, ${cityId}::uuid, 'VERIFIED_COUNTERPART')`;
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    // عضويّةُ الدائرةِ نفسُها لا تُعطي `VERIFIED_COUNTERPART` بلا رحلةٍ مكتملة.
    expect((await person("badr", codes.sami)).level).toBe("CIRCLE_MEMBER");
    // ولا أمرَ يضعُ حالةَ يومٍ مباشرة: الحقلُ الزائدُ لا يُغيّرُ شيئًا.
    const routine = await createRoutine();
    const day = await seedDay(routine, "CHECKIN_OPEN");
    expect(
      await mob("noura", "day.checkin", { day_id: day, present: true, state: "COMPLETED" }),
    ).toEqual({ ok: true });
    const [d] = await sql<
      { state: string }[]
    >`select state from mobility_routine_days where id = ${day}::uuid`;
    expect(d?.state).toBe("CHECKIN_OPEN");
  });

  it("No Block Oracle: مَن حظرَني يُجيبُ في كلِّ مسارٍ برمزٍ كجوابِ الرمزِ المجهولِ حرفًا", async () => {
    await reset();
    // سامي حظرَ بدرًا. بدرٌ يجرّبُ رمزَ سامي ورمزًا مجهولًا في كلِّ مسار.
    await net("sami", "relationship.set", { wasla_code: codes.badr, state: "blocked" });
    expect(await person("badr", codes.sami)).toEqual(await person("badr", UNKNOWN_CODE));
    for (const [command, args] of [
      ["relationship.set", { state: "saved" }],
      ["endorsement.give", {}],
      ["endorsement.revoke", {}],
      ["endorsement.display", {}],
      ["circle.invite", { circle_id: malloryCircle }],
    ] as [string, Json][]) {
      const blocked = await net("badr", command, { ...args, wasla_code: codes.sami });
      const unknown = await net("badr", command, { ...args, wasla_code: UNKNOWN_CODE });
      expect(blocked).toEqual(unknown);
    }
    // نورة (مالكة) حظرَها سامي: إنشاءُ الجدولِ ومنحُ المشاهدةِ يُجيبانِ كالمجهول.
    await net("sami", "relationship.set", { wasla_code: codes.noura, state: "blocked" });
    const routine = await createRoutine();
    for (const [command, args] of [
      ["viewer.grant", { routine_id: routine }],
      ["viewer.revoke", { routine_id: routine }],
    ] as [string, Json][]) {
      expect(await mob("noura", command, { ...args, wasla_code: codes.sami })).toEqual(
        await mob("noura", command, { ...args, wasla_code: UNKNOWN_CODE }),
      );
    }
    const base: Json = {
      circle_id: circle,
      label: "x",
      pickup: { lat: 21.5, lng: 39.2, label: "a" },
      dropoff: { lat: 21.6, lng: 39.1, label: "b" },
      weekdays: 2,
      pickup_time: "02:00",
    };
    expect(
      await mob("noura", "routine.create", {
        ...base,
        driver_code: codes.sami,
        passengers: [{ self: true }],
      }),
    ).toEqual(
      await mob("noura", "routine.create", {
        ...base,
        driver_code: UNKNOWN_CODE,
        passengers: [{ self: true }],
      }),
    );
    expect(
      await mob("noura", "routine.create", {
        ...base,
        driver_self: true,
        passengers: [{ wasla_code: codes.sami }],
      }),
    ).toEqual(
      await mob("noura", "routine.create", {
        ...base,
        driver_self: true,
        passengers: [{ wasla_code: UNKNOWN_CODE }],
      }),
    );
  });

  it("No Block Oracle: عددُ أعضاءِ دائرةِ ثالثٍ في «شبكتي» يطابقُ قائمةَ أعضائِها", async () => {
    await reset();
    // بدرٌ وسامي عضوانِ في دائرةِ نورة، وسامي حظرَ بدرًا: الدائرةُ لا تكشفُ ذلك لبدرٍ لا بالقائمةِ ولا بالعدد.
    await net("sami", "relationship.set", { wasla_code: codes.badr, state: "blocked" });
    const detail = await circleView("badr", circle);
    const listed = ((detail.circle as Json).members as Json[]).filter((m) => m.status === "active");
    const summary = ((await overview("badr")).circles as Json[]).find((c) => c.id === circle);
    expect(listed.map((m) => m.wasla_code)).not.toContain(codes.sami);
    expect(summary?.active_members).toBe(listed.length);
    // والمالكةُ ترى العددَ الحقيقيَّ كما تراه في قائمتِها.
    const ownerDetail = await circleView("noura", circle);
    const ownerListed = ((ownerDetail.circle as Json).members as Json[]).filter(
      (m) => m.status === "active",
    );
    const ownerSummary = ((await overview("noura")).circles as Json[]).find((c) => c.id === circle);
    expect(ownerSummary?.active_members).toBe(ownerListed.length);
  });

  it("الحظرُ بينَ راكبِ الجدولِ ومشاهدِه في أيِّ اتّجاه: لا منحَ، والمنحةُ القائمةُ تُسحَبُ فورًا", async () => {
    await reset();
    // قبلَ المنح: بدرٌ (راكب) حظرَ دانة.
    await net("badr", "relationship.set", { wasla_code: codes.dana, state: "blocked" });
    let routine = await createRoutine();
    expect(
      await mob("noura", "viewer.grant", { routine_id: routine, wasla_code: codes.dana }),
    ).toEqual({
      ok: false,
      reason: "NOT_ELIGIBLE",
    });
    // وفي الاتّجاهِ الآخر: دانة حظرَت بدرًا.
    await reset();
    await net("dana", "relationship.set", { wasla_code: codes.badr, state: "blocked" });
    routine = await createRoutine();
    expect(
      await mob("noura", "viewer.grant", { routine_id: routine, wasla_code: codes.dana }),
    ).toEqual({
      ok: false,
      reason: "NOT_ELIGIBLE",
    });
    // بعدَ المنح: الحظرُ في أيٍّ من الاتّجاهين يسحبُها فورًا ويُشهَد.
    for (const [a, b] of [
      ["badr", "dana"],
      ["dana", "badr"],
    ] as [Who, Who][]) {
      await reset();
      routine = await createRoutine();
      expect(
        await mob("noura", "viewer.grant", { routine_id: routine, wasla_code: codes.dana }),
      ).toEqual({
        ok: true,
      });
      await seedDay(routine, "DRIVER_CONFIRMED");
      expect((await mobilityOverview("dana")).watching as Json[]).toHaveLength(1);
      await net(a, "relationship.set", { wasla_code: codes[b], state: "blocked" });
      const [n] = await sql<{ n: number }[]>`
        select count(*)::int as n from trip_status_viewers where routine_id = ${routine}::uuid`;
      expect(n?.n).toBe(0);
      expect((await mobilityOverview("dana")).watching as Json[]).toHaveLength(0);
    }
  });

  it("عروضُ الجولة 0 تسقطُ فورًا بالحظرِ في أيِّ اتّجاهٍ وبخروجِ السائقِ من الدائرة", async () => {
    const cases: [string, () => Promise<unknown>][] = [
      [
        "الراكبةُ تحظر",
        () => net("noura", "relationship.set", { wasla_code: codes.khalid, state: "blocked" }),
      ],
      [
        "السائقُ يحظر",
        () => net("khalid", "relationship.set", { wasla_code: codes.noura, state: "blocked" }),
      ],
      ["السائقُ يخرج", () => net("khalid", "circle.leave", { circle_id: circle })],
      [
        "المالكةُ تُخرجُه",
        () => net("noura", "circle.remove_member", { circle_id: circle, wasla_code: codes.khalid }),
      ],
    ];
    for (const [label, act] of cases) {
      await reset();
      const order = await insertOrder("noura");
      const [opened] = await sql<
        { r: Json }[]
      >`select open_circle_priority_round(${order}::uuid) as r`;
      expect(opened?.r.opened).toBe(true);
      expect(await roundZeroOfferStatus(order)).toBe("pending");
      await act();
      expect({ label, status: await roundZeroOfferStatus(order) }).toEqual({
        label,
        status: "cancelled",
      });
      const [claim] = await sql<{ r: Json }[]>`
        select claim_ride(${order}::uuid, ${driverRow.khalid}::uuid) as r`;
      expect(claim?.r.ok).toBe(false);
    }
  });

  it("سائقُ دائرتينِ للمالكةِ نفسِها: خروجُه من إحداهما لا يُسقِطُ عرضَه ما دامَ في الأخرى", async () => {
    await reset();
    const [second] = await sql<{ id: string }[]>`
      insert into circles (owner_user_id, city_id, name) values (${ids.noura}::uuid, ${cityId}::uuid, 'العمل')
      returning id`;
    const secondId = second?.id ?? "";
    await addMember(secondId, "khalid");
    const order = await insertOrder("noura");
    await sql`select open_circle_priority_round(${order}::uuid)`;
    await net("khalid", "circle.leave", { circle_id: circle });
    expect(await roundZeroOfferStatus(order)).toBe("pending");
    await net("khalid", "circle.leave", { circle_id: secondId });
    expect(await roundZeroOfferStatus(order)).toBe("cancelled");
    await sql`delete from circles where id = ${secondId}::uuid`;
  });

  it("سقوطُ الوصولِ فورًا: الخروجُ وسحبُ التزكيةِ وسحبُ المشاهدة", async () => {
    await reset();
    expect((await circleView("sami", circle)).found).toBe(true);
    expect(await net("sami", "circle.leave", { circle_id: circle })).toEqual({ ok: true });
    expect(await circleView("sami", circle)).toEqual({ found: false });
    expect(((await overview("sami")).circles as Json[]).map((c) => c.id)).not.toContain(circle);

    await reset();
    expect(await net("badr", "endorsement.give", { wasla_code: codes.sami })).toEqual({ ok: true });
    expect(await net("sami", "endorsement.display", { wasla_code: codes.badr })).toEqual({
      ok: true,
    });
    const shown = (await person("dana", codes.sami)).endorsement as Json;
    expect(shown.endorsed_by_circle_members as Json[]).toHaveLength(1);
    expect(await net("badr", "endorsement.revoke", { wasla_code: codes.sami })).toEqual({
      ok: true,
    });
    const hidden = (await person("dana", codes.sami)).endorsement as Json;
    expect(hidden.endorsed_by_circle_members as Json[]).toHaveLength(0);

    await reset();
    const routine = await createRoutine();
    await mob("noura", "viewer.grant", { routine_id: routine, wasla_code: codes.dana });
    await seedDay(routine, "DRIVER_CONFIRMED");
    expect((await mobilityOverview("dana")).watching as Json[]).toHaveLength(1);
    expect(
      await mob("noura", "viewer.revoke", { routine_id: routine, wasla_code: codes.dana }),
    ).toEqual({
      ok: true,
    });
    expect((await mobilityOverview("dana")).watching as Json[]).toHaveLength(0);
  });

  it("حذفُ الدائرةِ بجدولٍ قائمٍ ينجحُ ويُزيلُ الجدولَ ومنحَ مشاهدتِه معًا", async () => {
    await reset();
    const [temp] = await sql<{ id: string }[]>`
      insert into circles (owner_user_id, city_id, name) values (${ids.noura}::uuid, ${cityId}::uuid, 'مؤقتة')
      returning id`;
    const tempId = temp?.id ?? "";
    for (const who of ["khalid", "badr", "dana"] as Who[]) await addMember(tempId, who);
    const routine = await createRoutine({ circle_id: tempId, pickup_time: "04:00" });
    await mob("noura", "viewer.grant", { routine_id: routine, wasla_code: codes.dana });
    expect(await net("noura", "circle.delete", { circle_id: tempId })).toEqual({ ok: true });
    const [left] = await sql<{ r: number; v: number }[]>`
      select (select count(*)::int from mobility_routines where id = ${routine}::uuid) as r,
             (select count(*)::int from trip_status_viewers where routine_id = ${routine}::uuid) as v`;
    expect(left).toEqual({ r: 0, v: 0 });
  });

  it("التصديرُ لا يكشفُ مَن حظرَني، ويُصدِّرُ لصاحبِ الحظرِ قرارَه وحدَه", async () => {
    await reset();
    await net("sami", "relationship.set", { wasla_code: codes.badr, state: "blocked" });
    const [exported] = await sql<{ r: Json }[]>`select export_my_data(${TG.badr}::bigint) as r`;
    const text = JSON.stringify(exported?.r ?? {});
    expect(text).not.toContain(codes.sami);
    const [samiExport] = await sql<{ r: Json }[]>`select export_my_data(${TG.sami}::bigint) as r`;
    expect(JSON.stringify(samiExport?.r ?? {})).toContain(codes.badr);
  });
});
