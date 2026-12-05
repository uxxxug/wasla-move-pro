/**
 * الغرض: رحلاتُ الدائرةِ المتكرّرة على قاعدةٍ حقيقيّة (`WR-66` · ADR 0328) — ما لا تقيسُه الوحدة:
 *   ــ الأهليّةُ في القاعدة: السائقُ والراكبُ عضوانِ نشطانِ في دائرةِ المالك، والتابعُ للمالكِ وحدَه،
 *      وراكبٌ غيرُ مؤهَّلٍ يُسقِطُ الإنشاءَ كلَّه (لا جدولَ نصفَ مكتوب).
 *   ــ منعُ تداخلِ نافذتينِ للسائقِ عندَ الإنشاءِ والاستئناف، والتماسُّ عندَ الحدِّ مسموح.
 *   ــ آلةُ الحالةِ اليوميّة: الإنشاءُ الكسولُ متساوي القوّة، وتأكيدُ الصباح، وتأكيدُ السائق، والاعتذارُ
 *      الطارئُ إلى Wasla Move بنيّةٍ لمالكِه وحدَه، والإكمالُ والإلغاءُ بسبب، والانتقالاتُ الممنوعة.
 *   ــ `No Block Oracle` وعزلُ الدائرة: الغريبُ «لا يوم»، والمشاهدُ يرى الحالةَ في نافذتِها وحدَها بلا
 *      مكان، ومنحُ المشاهدةِ وسحبُها في `circle_consent_log`، وخروجُ العضوِ أو الحظرُ يُنهي الجدول.
 *   ــ حقوقُ البيانات: `export_my_data` يُصدِّرُ القسمين، و`erase_my_account` يمحو الجداولَ والتوابع.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type MobilityCommand,
  readMobilityOverview,
  runMobilityCommand,
} from "../../packages/application/network/mobility-routine.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createMobilityStore } from "../../packages/infrastructure/network/mobility-adapters.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const CITY_CODE = "wr66c";

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفِّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = {
  amal: 991_660_001,
  khalid: 991_660_002,
  badr: 991_660_003,
  dana: 991_660_004,
  fahad: 991_660_005,
  omar: 991_660_006,
} as const;
type Who = keyof typeof TG;

let sql: Sql;
let cityId = "";
let circleId = "";
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;

async function insertUser(telegramId: number, role: string, fullName: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${telegramId}, ${cityId}, ${role}, ${fullName}, 'ar')
    returning id
  `;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  return row.id;
}

async function codeOf(userId: string): Promise<string> {
  const [row] = await sql<
    { c: string }[]
  >`select wasla_code as c from wasla_identities where user_id = ${userId}`;
  if (row === undefined) throw new Error("لا هويّةَ للمستخدم");
  return row.c;
}

const store = () => createMobilityStore(sql);

async function run(who: Who, command: MobilityCommand["command"], args: Record<string, unknown>) {
  const result = await runMobilityCommand(store(), ids[who], { command, args });
  return result.ok ? result.value : { error: result.error };
}

async function overview(who: Who) {
  const result = await readMobilityOverview(store(), ids[who]);
  if (!result.ok) throw new Error(result.error);
  return result.value as {
    dependents: { dependent_id: string; first_name: string }[];
    routines: Record<string, unknown>[];
    watching: Record<string, unknown>[];
  };
}

function routineArgs(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    circle_id: circleId,
    label: "مدرسة سارة",
    pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
    dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
    weekdays: 127,
    pickup_time: "06:45",
    window_minutes: 30,
    driver_code: codes.khalid,
    passengers: [{ wasla_code: codes.badr }],
    ...extra,
  };
}

async function createRoutine(extra: Record<string, unknown> = {}): Promise<string> {
  const created = await run("amal", "routine.create", routineArgs(extra));
  if (!("routine_id" in created) || typeof created.routine_id !== "string") {
    throw new Error(`تعذّرَ إنشاءُ الجدول: ${JSON.stringify(created)}`);
  }
  return created.routine_id;
}

/** يومُ اليومِ لجدولٍ مُهيّأً بنافذةٍ تبدأُ بعدَ `startInMinutes` وحالةٍ معلومة — بذرٌ لا يمرُّ بالمنتج. */
async function seedToday(routineId: string, startInMinutes: number, state = "CHECKIN_OPEN") {
  await overview("amal");
  const [row] = await sql<{ id: string }[]>`
    update mobility_routine_days
       set window_start = now() + make_interval(mins => ${startInMinutes}),
           window_end = now() + make_interval(mins => ${startInMinutes + 30}),
           state = ${state}, present = null, reason = null, move_order_id = null
     where routine_id = ${routineId} and service_date = (now() at time zone 'Asia/Riyadh')::date
    returning id
  `;
  if (row === undefined) throw new Error("لا يومَ لليوم");
  return row.id;
}

async function dayState(dayId: string) {
  const [row] = await sql<{ state: string; present: boolean | null; reason: string | null }[]>`
    select state, present, reason from mobility_routine_days where id = ${dayId}
  `;
  return row;
}

async function routineStatus(routineId: string) {
  const [row] = await sql<{ status: string; ended_reason: string | null }[]>`
    select status, ended_reason from mobility_routines where id = ${routineId}
  `;
  return row;
}

async function cleanup(): Promise<void> {
  if (cityId === "") return;
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from circle_consent_log where city_id = ${cityId}`;
  });
  await sql`delete from trip_status_viewers where city_id = ${cityId}`;
  await sql`delete from mobility_routine_days where city_id = ${cityId}`;
  // `WR-68` — طلباتُ بديلِ Move المبذورةُ في اختبارِ الربط (بعدَ الأيّامِ لأنَّ `move_order_id` يشيرُ إليها).
  await sql`delete from orders where city_id = ${cityId}`;
  await sql`delete from mobility_routine_passengers where city_id = ${cityId}`;
  await sql`delete from mobility_routines where city_id = ${cityId}`;
  await sql`delete from managed_dependents where city_id = ${cityId}`;
  await sql`delete from circle_members where city_id = ${cityId}`;
  await sql`delete from circles where city_id = ${cityId}`;
  await sql`delete from network_relationships where city_id = ${cityId}`;
  const rows = await sql<{ id: string }[]>`select id from users where city_id = ${cityId}`;
  for (const { id } of rows) {
    await sql`delete from user_consents where user_id = ${id}`;
    await sql`delete from audit_log where actor_user_id = ${id}`;
    await sql`delete from drivers where user_id = ${id}`;
    await sql`delete from riders where user_id = ${id}`;
    await sql`delete from wasla_identities where user_id = ${id}`;
    await sql`delete from users where id = ${id}`;
  }
  await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
}

async function addMember(who: Who) {
  await sql`
    insert into circle_members (circle_id, member_user_id, city_id, status, joined_at)
    values (${circleId}, ${ids[who]}, ${cityId}, 'active', now())
    on conflict (circle_id, member_user_id) do update set status = 'active', joined_at = now(), expires_at = null
  `;
}

/** `WR-68` — طلبُ نقلٍ قائمٌ لراكبٍ — بذرٌ لا يمرُّ بالمنتج (الربطُ هو المقيس). */
async function insertOrder(who: Who, status = "searching"): Promise<string> {
  const [rider] = await sql<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${cityId}, ${ids[who]})
    on conflict (user_id) do update set user_id = excluded.user_id returning id
  `;
  const [order] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since)
    values (${cityId}, ${rider?.id ?? null}, 'transport', ${status}::order_status,
            'SRID=4326;POINT(39.2 21.5)'::geography, 0, now())
    returning id
  `;
  if (order === undefined) throw new Error("تعذّرَ بذرُ الطلب");
  return order.id;
}

async function linkedOrder(dayId: string): Promise<string | null> {
  const [row] = await sql<{ move_order_id: string | null }[]>`
    select move_order_id from mobility_routine_days where id = ${dayId}
  `;
  return row?.move_order_id ?? null;
}

/** يُنهي كلَّ جدولٍ قائمٍ للمالك لتبدأَ الحالةُ التاليةُ نظيفةً — بذرٌ لا يمرُّ بالمنتج. */
async function endAllRoutines() {
  await sql`update mobility_routines set status = 'ended', ended_reason = 'OWNER' where owner_user_id = ${ids.amal} and status <> 'ended'`;
}

async function block(a: Who, b: Who) {
  await sql`
    insert into network_relationships (owner_user_id, counterpart_user_id, city_id, state)
    values (${ids[a]}, ${ids[b]}, ${cityId}, 'blocked')
    on conflict (owner_user_id, counterpart_user_id) do update set state = 'blocked', updated_at = now()
  `;
}

async function unblockAll() {
  await sql`delete from network_relationships where city_id = ${cityId}`;
}

async function viewerRows(routineId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from trip_status_viewers where routine_id = ${routineId}
  `;
  return row?.n ?? -1;
}

async function revokeLogs(who: Who): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from circle_consent_log
     where subject_user_id = ${ids[who]} and action = 'mobility.viewer_revoke'
  `;
  return row?.n ?? -1;
}

/** جدولٌ نشطٌ بسائقٍ خالدٍ وراكبٍ بدرٍ ومشاهدةٍ دانة، يرى فيه المشاهدُ حالةَ اليومِ فعلًا. */
async function watchedRoutine(): Promise<string> {
  await endAllRoutines();
  const routineId = await createRoutine({ pickup_time: "19:00" });
  expect(
    await run("amal", "viewer.grant", { routine_id: routineId, wasla_code: codes.dana }),
  ).toEqual({ ok: true });
  await seedToday(routineId, 20, "DRIVER_CONFIRMED");
  expect((await overview("dana")).watching).toHaveLength(1);
  return routineId;
}

describeIf("رحلاتُ الدائرةِ المتكرّرة على قاعدةٍ حقيقيّة (WR-66)", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${CITY_CODE}, 'مدينة اختبار WR-66', 'WR-66 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id
    `;
    if (city === undefined) throw new Error("تعذّرَ تهيئةُ مدينةِ الاختبار");
    cityId = city.id;
    await cleanup();
    ids.amal = await insertUser(TG.amal, "rider", "أمل السالم");
    ids.khalid = await insertUser(TG.khalid, "driver", "خالد العتيبي");
    ids.badr = await insertUser(TG.badr, "rider", "بدر");
    ids.dana = await insertUser(TG.dana, "rider", "دانة");
    ids.fahad = await insertUser(TG.fahad, "rider", "فهد");
    ids.omar = await insertUser(TG.omar, "driver", "عمر");
    for (const who of Object.keys(TG) as Who[]) codes[who] = await codeOf(ids[who]);
    const [circle] = await sql<{ id: string }[]>`
      insert into circles (owner_user_id, city_id, name) values (${ids.amal}, ${cityId}, 'العائلة')
      returning id
    `;
    circleId = circle?.id ?? "";
    for (const who of ["khalid", "badr", "dana"] as Who[]) await addMember(who);
  });

  afterAll(async () => {
    await cleanup();
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from cities where code = ${CITY_CODE}`;
    await sql.end();
  });

  it("الدوالُّ لدورِ الخدمةِ وحدَه، والجداولُ الخمسةُ بأمانِ صفوفٍ ولا صلاحيّةَ للعامّة", async () => {
    for (const fn of [
      "mobility_overview(uuid)",
      "mobility_command(uuid, text, jsonb)",
      "mobility_move_intent(uuid, uuid)",
      "mobility_materialize_today(uuid)",
    ]) {
      const [row] = await sql<{ anon: boolean; auth: boolean }[]>`
        select has_function_privilege('anon', ${fn}, 'execute') as anon,
               has_function_privilege('authenticated', ${fn}, 'execute') as auth
      `;
      expect({ fn, ...row }).toEqual({ fn, anon: false, auth: false });
    }
    const tables = await sql<{ relname: string; rls: boolean; anon: boolean }[]>`
      select c.relname, c.relrowsecurity as rls, has_table_privilege('anon', c.oid, 'select') as anon
        from pg_class c
       where c.relname in ('managed_dependents', 'mobility_routines', 'mobility_routine_passengers',
                           'mobility_routine_days', 'trip_status_viewers') and c.relkind = 'r'
    `;
    expect(tables).toHaveLength(5);
    for (const t of tables)
      expect({ t: t.relname, rls: t.rls, anon: t.anon }).toEqual({
        t: t.relname,
        rls: true,
        anon: false,
      });
  });

  it("التابعُ المُدار: اسمٌ أوّلُ وحدَه، لوليِّه وحدَه، وحدُّ العشرة", async () => {
    const added = await run("amal", "dependent.add", { first_name: "سارة" });
    expect(added).toMatchObject({ ok: true });
    const view = await overview("amal");
    expect(view.dependents.map((d) => d.first_name)).toEqual(["سارة"]);
    expect(
      await run("fahad", "dependent.remove", { dependent_id: view.dependents[0]?.dependent_id }),
    ).toEqual({
      error: "DEPENDENT_NOT_FOUND",
    });
    for (let i = 0; i < 9; i++) await run("amal", "dependent.add", { first_name: `ت${i}` });
    expect(await run("amal", "dependent.add", { first_name: "زائد" })).toEqual({
      error: "DEPENDENT_LIMIT",
    });
    await sql`delete from managed_dependents where guardian_user_id = ${ids.amal} and first_name <> 'سارة'`;
  });

  it("الأهليّة: سائقٌ خارجَ الدائرةِ أو مجهولٌ مرفوض، وراكبٌ غيرُ مؤهَّلٍ يُسقِطُ الإنشاءَ كلَّه", async () => {
    expect(await run("amal", "routine.create", routineArgs({ driver_code: codes.omar }))).toEqual({
      error: "DRIVER_NOT_ELIGIBLE",
    });
    expect(await run("amal", "routine.create", routineArgs({ driver_code: "" }))).toEqual({
      error: "DRIVER_NOT_ELIGIBLE",
    });
    const before = await sql`select 1 from mobility_routines where owner_user_id = ${ids.amal}`;
    expect(
      await run(
        "amal",
        "routine.create",
        routineArgs({ passengers: [{ wasla_code: codes.badr }, { wasla_code: codes.fahad }] }),
      ),
    ).toEqual({ error: "PASSENGER_NOT_ELIGIBLE" });
    const after = await sql`select 1 from mobility_routines where owner_user_id = ${ids.amal}`;
    expect(after.length).toBe(before.length);
    expect(await run("khalid", "routine.create", routineArgs())).toEqual({
      error: "CIRCLE_NOT_FOUND",
    });
  });

  it("منعُ تداخلِ نافذتينِ للسائق: عندَ الإنشاءِ والاستئناف، والتماسُّ عندَ الحدِّ مسموح", async () => {
    const [{ dependent_id: sara } = { dependent_id: "" }] = (await overview("amal")).dependents;
    const first = await createRoutine({
      passengers: [{ dependent_id: sara }, { wasla_code: codes.badr }],
    });
    expect(await run("amal", "routine.create", routineArgs({ pickup_time: "07:00" }))).toEqual({
      error: "DRIVER_OVERLAP",
    });
    const touching = await createRoutine({ pickup_time: "07:15", weekdays: 1 });
    await run("amal", "routine.end", { routine_id: touching });
    await run("amal", "routine.pause", { routine_id: first });
    const second = await createRoutine({ pickup_time: "07:00" });
    expect(await run("amal", "routine.resume", { routine_id: first })).toEqual({
      error: "DRIVER_OVERLAP",
    });
    await run("amal", "routine.end", { routine_id: second });
    expect(await run("amal", "routine.resume", { routine_id: first })).toEqual({ ok: true });
    expect(await run("khalid", "routine.pause", { routine_id: first })).toEqual({
      error: "ROUTINE_NOT_FOUND",
    });
  });

  it("آلةُ الحالةِ اليوميّة: كسولٌ متساوي القوّة، تأكيدُ الصباح، تأكيدُ السائق، الاعتذارُ إلى Move، الإكمال", async () => {
    const [routine] = await sql<{ id: string }[]>`
      select id from mobility_routines where owner_user_id = ${ids.amal} and status = 'active'
    `;
    const routineId = routine?.id ?? "";
    await overview("amal");
    await overview("khalid");
    const days = await sql`select 1 from mobility_routine_days where routine_id = ${routineId}`;
    expect(days.length).toBe(1);

    const dayId = await seedToday(routineId, 30);
    expect(await run("khalid", "day.confirm", { day_id: dayId })).toEqual({
      error: "INVALID_TRANSITION",
    });
    expect(await run("khalid", "day.checkin", { day_id: dayId, present: true })).toEqual({
      error: "DAY_NOT_FOUND",
    });
    expect(await run("amal", "day.checkin", { day_id: dayId, present: true })).toEqual({
      ok: true,
    });
    expect(await run("khalid", "day.confirm", { day_id: dayId })).toEqual({ ok: true });
    expect((await dayState(dayId))?.state).toBe("DRIVER_CONFIRMED");

    const driverView = await overview("khalid");
    const card = driverView.routines[0] as {
      role: string;
      passengers: { first_name: string; dependent_id?: unknown }[];
    };
    expect(card.role).toBe("driver");
    expect(card.passengers.map((p) => p.first_name).sort()).toEqual(["بدر", "سارة"]);
    expect(card.passengers.every((p) => p.dependent_id === null)).toBe(true);

    expect(
      await run("khalid", "day.apologize", { day_id: dayId, reason: "عطلٌ في السيارة" }),
    ).toEqual({ ok: true });
    expect(await dayState(dayId)).toEqual({
      state: "HANDED_OFF_TO_MOVE",
      present: true,
      reason: "عطلٌ في السيارة",
    });
    const intent = await runMobilityCommand(store(), ids.amal, {
      command: "day.move_intent",
      day_id: dayId,
    });
    expect(intent.ok && intent.value).toEqual({
      ok: true,
      pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
      dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
    });
    const driverIntent = await runMobilityCommand(store(), ids.khalid, {
      command: "day.move_intent",
      day_id: dayId,
    });
    expect(driverIntent.ok ? driverIntent.value : driverIntent.error).toBe("DAY_NOT_FOUND");
    expect(
      await run("amal", "day.link_move_order", {
        day_id: dayId,
        order_id: "00000000-0000-4000-8000-000000000000",
      }),
    ).toEqual({ error: "ORDER_NOT_FOUND" });
    expect(await run("khalid", "day.complete", { day_id: dayId })).toEqual({
      error: "INVALID_TRANSITION",
    });
    expect(await run("amal", "day.complete", { day_id: dayId })).toEqual({ ok: true });
    expect(await run("amal", "day.cancel", { day_id: dayId, reason: "متأخّر" })).toEqual({
      error: "INVALID_TRANSITION",
    });

    const absent = await seedToday(routineId, 30);
    expect(await run("amal", "day.checkin", { day_id: absent, present: false })).toEqual({
      ok: true,
    });
    expect((await dayState(absent))?.state).toBe("SKIPPED");

    const cancelled = await seedToday(routineId, 30);
    expect(await run("amal", "day.cancel", { day_id: cancelled, reason: "إجازة" })).toEqual({
      ok: true,
    });
    expect((await dayState(cancelled))?.state).toBe("CANCELLED_WITH_REASON");

    const expired = await seedToday(routineId, -90);
    await overview("amal");
    expect((await dayState(expired))?.state).toBe("SKIPPED");
  });

  it("ربطُ طلبِ البديل (WR-68): متساوي القوّةِ عندَ الإعادة، لا يُستبدَلُ ولا يُسرَق، وطلبانِ متزامنانِ يُثبِّتُ القفلُ أحدَهما", async () => {
    await endAllRoutines();
    const routineId = await createRoutine();
    const dayId = await seedToday(routineId, 60);
    expect(await run("khalid", "day.apologize", { day_id: dayId, reason: "عطلٌ طارئ" })).toEqual({
      ok: true,
    });
    const amalOrder1 = await insertOrder("amal");
    const amalOrder2 = await insertOrder("amal");
    const badrOrder = await insertOrder("badr");

    // طلبُ غيرِ المالكِ لا يُربَط، والغريبُ لا يجدُ اليوم (No Block Oracle)، والمعرّفُ التالفُ «لا طلب».
    expect(
      await run("amal", "day.link_move_order", { day_id: dayId, order_id: badrOrder }),
    ).toEqual({
      error: "ORDER_NOT_FOUND",
    });
    expect(
      await run("badr", "day.link_move_order", { day_id: dayId, order_id: badrOrder }),
    ).toEqual({
      error: "DAY_NOT_FOUND",
    });
    expect(await run("amal", "day.link_move_order", { day_id: dayId, order_id: "x" })).toEqual({
      error: "ORDER_NOT_FOUND",
    });

    // سباق: طلبانِ مختلفانِ في آنٍ واحد ⇒ قفلُ الصفِّ يُثبِّتُ واحدًا، والآخرُ انتقالٌ ممنوع.
    const raced = await Promise.all([
      run("amal", "day.link_move_order", { day_id: dayId, order_id: amalOrder1 }),
      run("amal", "day.link_move_order", { day_id: dayId, order_id: amalOrder2 }),
    ]);
    expect(raced.filter((r) => "ok" in r && r.ok === true)).toHaveLength(1);
    expect(raced.filter((r) => "error" in r && r.error === "INVALID_TRANSITION")).toHaveLength(1);
    const linked = (await linkedOrder(dayId)) ?? "";
    expect([amalOrder1, amalOrder2]).toContain(linked);
    const other = linked === amalOrder1 ? amalOrder2 : amalOrder1;

    // إعادةُ الطلبِ نفسِه بعدَ ضياعِ الردِّ نجاحٌ بلا كتابة؛ وطلبٌ آخرُ لا يستبدلُه.
    const [before] = await sql<{ updated_at: Date }[]>`
      select updated_at from mobility_routine_days where id = ${dayId}
    `;
    expect(await run("amal", "day.link_move_order", { day_id: dayId, order_id: linked })).toEqual({
      ok: true,
      outcome: "linked",
      order_id: linked,
    });
    const [after] = await sql<{ updated_at: Date }[]>`
      select updated_at from mobility_routine_days where id = ${dayId}
    `;
    expect(after?.updated_at.getTime()).toBe(before?.updated_at.getTime());
    expect(await run("amal", "day.link_move_order", { day_id: dayId, order_id: other })).toEqual({
      error: "INVALID_TRANSITION",
    });
    expect(await linkedOrder(dayId)).toBe(linked);

    // بعدَ الإكمالِ تبقى الإعادةُ نفسُها صادقة، والربطُ ثابت.
    expect(await run("amal", "day.complete", { day_id: dayId })).toEqual({ ok: true });
    expect(await run("amal", "day.link_move_order", { day_id: dayId, order_id: linked })).toEqual({
      ok: true,
      outcome: "linked",
      order_id: linked,
    });
    expect(await run("badr", "day.link_move_order", { day_id: dayId, order_id: linked })).toEqual({
      error: "DAY_NOT_FOUND",
    });
    expect(await linkedOrder(dayId)).toBe(linked);
    expect((await dayState(dayId))?.state).toBe("COMPLETED");
    // الطلباتُ المبذورةُ «تبحث»، فتُزالُ كي لا تحجبَ محوَ الحسابِ في الحالةِ التالية (`ACTIVE_ORDER`).
    await sql`delete from orders where id in (${amalOrder1}, ${amalOrder2}, ${badrOrder})`;
    expect(await linkedOrder(dayId)).toBeNull();
  });

  it("استردادُ ربطِ طلبِ البديل (WR-69): بعدَ إغلاقِ التطبيقِ من القاعدةِ وحدَها، بلا تخمينٍ ولا نقلٍ ولا إنشاءِ طلب", async () => {
    await endAllRoutines();
    const ordersCount = async () => {
      const [row] = await sql<
        { n: number }[]
      >`select count(*)::int as n from orders where city_id = ${cityId}`;
      return row?.n ?? -1;
    };
    const updatedAt = async (dayId: string) => {
      const [row] = await sql<{ updated_at: Date }[]>`
        select updated_at from mobility_routine_days where id = ${dayId}
      `;
      return row?.updated_at.getTime();
    };
    const todayOf = async (routineId: string) => {
      const routine = (await overview("amal")).routines.find((r) => r.routine_id === routineId);
      return routine?.today as { state: string; move_order_linked: boolean } | undefined;
    };
    const handedOff = async (pickupTime: string) => {
      const routineId = await createRoutine({ pickup_time: pickupTime });
      const dayId = await seedToday(routineId, 60);
      expect(await run("khalid", "day.apologize", { day_id: dayId, reason: "عطلٌ طارئ" })).toEqual({
        ok: true,
      });
      return { routineId, dayId };
    };

    // ١) أُنشئَ الطلبُ ثمَّ أُغلِقَ التطبيقُ قبلَ الربط: لا شيءَ في الواجهة — القاعدةُ وحدَها تعرفُ السياق.
    const first = await handedOff("06:45");
    const order1 = await insertOrder("amal");
    const foreign = await insertOrder("badr");
    const cancelled = await insertOrder("amal", "cancelled");
    expect(await todayOf(first.routineId)).toMatchObject({
      state: "HANDED_OFF_TO_MOVE",
      move_order_linked: false,
    });
    // الغريبُ لا يجدُ اليومَ (No Block Oracle)، والسائقُ ليسَ مالكَه.
    expect(await run("badr", "day.recover_move_order", { day_id: first.dayId })).toEqual({
      error: "DAY_NOT_FOUND",
    });
    expect(await run("khalid", "day.recover_move_order", { day_id: first.dayId })).toEqual({
      error: "DAY_NOT_FOUND",
    });
    // ٧) الاستردادُ لا يُنشئُ طلبًا أبدًا، وطلبُ غيري والملغى ليسا مرشَّحَين — مرشَّحٌ واحدٌ فيُربَط.
    const countBefore = await ordersCount();
    expect(await run("amal", "day.recover_move_order", { day_id: first.dayId })).toEqual({
      ok: true,
      outcome: "linked",
      order_id: order1,
    });
    expect(await ordersCount()).toBe(countBefore);
    expect(await linkedOrder(first.dayId)).toBe(order1);
    expect(await todayOf(first.routineId)).toMatchObject({ move_order_linked: true });

    // ٢) تساوي الأثر: الاستردادُ والربطُ الصريحُ يعيدانِ الطلبَ نفسَه بلا كتابة.
    const stamp = await updatedAt(first.dayId);
    expect(await run("amal", "day.recover_move_order", { day_id: first.dayId })).toEqual({
      ok: true,
      outcome: "linked",
      order_id: order1,
    });
    expect(
      await run("amal", "day.link_move_order", { day_id: first.dayId, order_id: order1 }),
    ).toEqual({ ok: true, outcome: "linked", order_id: order1 });
    expect(await updatedAt(first.dayId)).toBe(stamp);
    expect(await ordersCount()).toBe(countBefore);

    // ٣) طلبُ مستخدمٍ آخرَ مرفوضٌ كالمعدوم (ضدَّ IDOR)، والملغى كذلك.
    const second = await handedOff("19:00");
    expect(
      await run("amal", "day.link_move_order", { day_id: second.dayId, order_id: foreign }),
    ).toEqual({ error: "ORDER_NOT_FOUND" });
    expect(
      await run("amal", "day.link_move_order", { day_id: second.dayId, order_id: cancelled }),
    ).toEqual({ error: "ORDER_NOT_FOUND" });

    // ٤) طلبٌ مربوطٌ بيومٍ آخرَ لا يُنقَلُ ولا يُكرَّر، ولا يُرشَّحُ للاسترداد.
    expect(
      await run("amal", "day.link_move_order", { day_id: second.dayId, order_id: order1 }),
    ).toEqual({ error: "ORDER_ALREADY_LINKED" });
    expect(await run("amal", "day.recover_move_order", { day_id: second.dayId })).toEqual({
      error: "NO_MOVE_ORDER",
    });
    expect(await linkedOrder(first.dayId)).toBe(order1);
    expect(await linkedOrder(second.dayId)).toBeNull();
    // والفهرسُ الفريدُ حاجزٌ أخيرٌ حتّى لكتابةٍ تتجاوزُ الدالّة.
    let violated = "";
    try {
      await sql`update mobility_routine_days set move_order_id = ${order1} where id = ${second.dayId}`;
    } catch (error) {
      violated = String((error as { code?: string }).code ?? "");
    }
    expect(violated).toBe("23505");
    // يومانِ يتسابقانِ على طلبٍ واحد ⇒ يُثبَّتُ لأحدِهما، والآخرُ `ORDER_ALREADY_LINKED`.
    const third = await handedOff("21:00");
    const contested = await insertOrder("amal");
    const raced = await Promise.all([
      run("amal", "day.link_move_order", { day_id: second.dayId, order_id: contested }),
      run("amal", "day.link_move_order", { day_id: third.dayId, order_id: contested }),
    ]);
    expect(raced.filter((r) => "ok" in r && r.ok === true)).toHaveLength(1);
    expect(raced.filter((r) => "error" in r && r.error === "ORDER_ALREADY_LINKED")).toHaveLength(1);
    const loser = (await linkedOrder(second.dayId)) === contested ? third.dayId : second.dayId;
    expect(await linkedOrder(loser)).toBeNull();

    // ٥) أكثرُ من مرشَّح ⇒ اختيارٌ صريحٌ ولا ربطَ مُخمَّن، ثمَّ يربطُ المالكُ ما اختارَه.
    const optionA = await insertOrder("amal");
    const optionB = await insertOrder("amal");
    const choose = await run("amal", "day.recover_move_order", { day_id: loser });
    expect(choose).toMatchObject({ ok: true, outcome: "choose" });
    const candidates = (choose as unknown as { candidates: { order_id: string }[] }).candidates;
    expect(candidates.map((c) => c.order_id).sort()).toEqual([optionA, optionB].sort());
    expect(await linkedOrder(loser)).toBeNull();

    // ٦) عطلُ الاتّصالِ أثناءَ الربط: لا كتابة، والسياقُ المعلَّقُ باقٍ، ثمَّ تنجحُ المحاولةُ التالية.
    const broken = {
      ...store(),
      command: async () => ({
        ok: false as const,
        error: { code: "MOBILITY_STORE_FAILED" as const },
      }),
    };
    const failed = await runMobilityCommand(broken, ids.amal, {
      command: "day.link_move_order",
      args: { day_id: loser, order_id: optionB },
    });
    expect(failed.ok ? failed.value : failed.error).toBe("NETWORK_STORE_NOT_AVAILABLE");
    expect(await linkedOrder(loser)).toBeNull();
    const pending = (await overview("amal")).routines
      .map((r) => r.today as { day_id: string; move_order_linked: boolean } | null)
      .find((d) => d?.day_id === loser);
    expect(pending?.move_order_linked).toBe(false);
    const countBeforeRetry = await ordersCount();
    expect(await run("amal", "day.link_move_order", { day_id: loser, order_id: optionB })).toEqual({
      ok: true,
      outcome: "linked",
      order_id: optionB,
    });
    expect(await linkedOrder(loser)).toBe(optionB);
    expect(await ordersCount()).toBe(countBeforeRetry);

    // يومٌ لم يُسلَّمْ إلى Move لا استردادَ فيه.
    await endAllRoutines();
    const fresh = await createRoutine({ pickup_time: "06:45" });
    const open = await seedToday(fresh, 60);
    expect(await run("amal", "day.recover_move_order", { day_id: open })).toEqual({
      error: "INVALID_TRANSITION",
    });

    await sql`delete from orders where city_id = ${cityId}`;
  });

  it("No Block Oracle: الغريبُ لا يجدُ اليومَ ولا الجدول، ولا يراه في نظرتِه", async () => {
    const [routine] = await sql<{ id: string }[]>`
      select id from mobility_routines where owner_user_id = ${ids.amal} and status = 'active'
    `;
    const dayId = await seedToday(routine?.id ?? "", 30);
    expect(await run("fahad", "day.confirm", { day_id: dayId })).toEqual({
      error: "DAY_NOT_FOUND",
    });
    expect(await run("fahad", "day.cancel", { day_id: dayId, reason: "x" })).toEqual({
      error: "DAY_NOT_FOUND",
    });
    expect(
      await run("fahad", "viewer.grant", { routine_id: routine?.id, wasla_code: codes.fahad }),
    ).toEqual({
      error: "ROUTINE_NOT_FOUND",
    });
    const view = await overview("fahad");
    expect(view.routines).toEqual([]);
    expect(view.watching).toEqual([]);
  });

  it("مشاهدُ الحالة: بموافقةٍ مُسجَّلة، في النافذةِ وحدَها، بلا مكانٍ ولا وصف", async () => {
    const [routine] = await sql<{ id: string }[]>`
      select id from mobility_routines where owner_user_id = ${ids.amal} and status = 'active'
    `;
    const routineId = routine?.id ?? "";
    expect(
      await run("amal", "viewer.grant", { routine_id: routineId, wasla_code: codes.fahad }),
    ).toEqual({
      error: "NOT_ELIGIBLE",
    });
    expect(await run("amal", "viewer.grant", { routine_id: routineId, wasla_code: "" })).toEqual({
      found: false,
    });
    expect(
      await run("amal", "viewer.grant", { routine_id: routineId, wasla_code: codes.dana }),
    ).toEqual({ ok: true });
    const log = await sql<{ action: string }[]>`
      select action from circle_consent_log where subject_user_id = ${ids.dana} and action like 'mobility.%'
    `;
    expect(log.map((l) => l.action)).toEqual(["mobility.viewer_grant"]);

    await seedToday(routineId, 20, "DRIVER_CONFIRMED");
    const watching = (await overview("dana")).watching;
    expect(watching).toHaveLength(1);
    expect(Object.keys(watching[0] ?? {}).sort()).toEqual([
      "owner_first_name",
      "state",
      "window_end",
      "window_start",
    ]);
    expect(watching[0]?.owner_first_name).toBe("أمل");

    await seedToday(routineId, 120, "DRIVER_CONFIRMED");
    expect((await overview("dana")).watching).toEqual([]);

    expect(
      await run("amal", "viewer.revoke", { routine_id: routineId, wasla_code: codes.dana }),
    ).toEqual({ ok: true });
    const after = await sql<{ action: string }[]>`
      select action from circle_consent_log where subject_user_id = ${ids.dana} and action like 'mobility.%' order by id
    `;
    expect(after.map((l) => l.action)).toEqual(["mobility.viewer_grant", "mobility.viewer_revoke"]);
  });

  it("عزلُ الدائرة: خروجُ الراكبِ من الدائرةِ أو حظرٌ بينَ السائقِ وراكبٍ يُنهي الجدول", async () => {
    const [routine] = await sql<{ id: string }[]>`
      select id from mobility_routines where owner_user_id = ${ids.amal} and status = 'active'
    `;
    const routineId = routine?.id ?? "";
    await sql`delete from circle_members where circle_id = ${circleId} and member_user_id = ${ids.badr}`;
    expect(await routineStatus(routineId)).toEqual({
      status: "ended",
      ended_reason: "MEMBERSHIP_CHANGED",
    });

    await addMember("badr");
    const again = await createRoutine({ pickup_time: "15:00" });
    await sql`
      insert into network_relationships (owner_user_id, counterpart_user_id, city_id, state)
      values (${ids.badr}, ${ids.khalid}, ${cityId}, 'blocked')
    `;
    expect(await routineStatus(again)).toEqual({
      status: "ended",
      ended_reason: "MEMBERSHIP_CHANGED",
    });
    await sql`delete from network_relationships where owner_user_id = ${ids.badr}`;
  });

  const partyPairs: [Who, Who, string][] = [
    ["amal", "khalid", "المالكُ يحظرُ السائق"],
    ["khalid", "amal", "السائقُ يحظرُ المالك"],
    ["amal", "badr", "المالكُ يحظرُ الراكب"],
    ["badr", "amal", "الراكبُ يحظرُ المالك"],
    ["khalid", "badr", "السائقُ يحظرُ الراكب"],
    ["badr", "khalid", "الراكبُ يحظرُ السائق"],
  ];
  for (const [blocker, blocked, title] of partyPairs) {
    it(`حظرُ الأطراف: ${title} ⇒ ينتهي الجدولُ وتُسحَبُ منحُ مشاهدتِه فورًا`, async () => {
      const routineId = await watchedRoutine();
      const before = await revokeLogs("dana");
      await block(blocker, blocked);
      expect(await routineStatus(routineId)).toEqual({
        status: "ended",
        ended_reason: "MEMBERSHIP_CHANGED",
      });
      expect(await viewerRows(routineId)).toBe(0);
      expect(await revokeLogs("dana")).toBe(before + 1);
      expect((await overview("dana")).watching).toEqual([]);
      expect((await overview("amal")).routines).toEqual([]);
      await unblockAll();
    });
  }

  const viewerPairs: [Who, Who, string][] = [
    ["amal", "dana", "المالكُ يحظرُ المشاهد"],
    ["dana", "amal", "المشاهدُ يحظرُ المالك"],
    ["khalid", "dana", "السائقُ يحظرُ المشاهد"],
    ["dana", "khalid", "المشاهدُ يحظرُ السائق"],
  ];
  for (const [blocker, blocked, title] of viewerPairs) {
    it(`حظرُ المشاهد: ${title} ⇒ تُسحَبُ منحتُه وحدَها ويبقى الجدول`, async () => {
      const routineId = await watchedRoutine();
      const before = await revokeLogs("dana");
      await block(blocker, blocked);
      expect((await routineStatus(routineId))?.status).toBe("active");
      expect(await viewerRows(routineId)).toBe(0);
      expect(await revokeLogs("dana")).toBe(before + 1);
      expect((await overview("dana")).watching).toEqual([]);
      if (blocker === "khalid" || blocked === "khalid") {
        expect(
          await run("amal", "viewer.grant", { routine_id: routineId, wasla_code: codes.dana }),
        ).toEqual({ error: "NOT_ELIGIBLE" });
      }
      await unblockAll();
    });
  }

  it("إنهاءُ المالكِ الجدولَ يسحبُ كلَّ منحِ المشاهدةِ فلا تبقى منحةٌ قائمة", async () => {
    const routineId = await watchedRoutine();
    const before = await revokeLogs("dana");
    expect(await run("amal", "routine.end", { routine_id: routineId })).toEqual({ ok: true });
    expect(await viewerRows(routineId)).toBe(0);
    expect(await revokeLogs("dana")).toBe(before + 1);
    expect((await overview("dana")).watching).toEqual([]);
  });

  it("الإنشاءُ يُرفَضُ إن وُجِدَ حظرٌ بينَ السائقِ والراكبِ في أيِّ اتّجاه", async () => {
    await endAllRoutines();
    for (const [a, b] of [
      ["khalid", "badr"],
      ["badr", "khalid"],
    ] as [Who, Who][]) {
      await block(a, b);
      expect(await run("amal", "routine.create", routineArgs({ pickup_time: "19:00" }))).toEqual({
        error: "PASSENGER_NOT_ELIGIBLE",
      });
      await unblockAll();
    }
  });

  it("حقوقُ البيانات: التصديرُ يحوي القسمين، والمحوُ يمحو الجداولَ والتوابعَ ويعدُّها", async () => {
    await createRoutine({ pickup_time: "17:00" });
    const [exported] = await sql<
      { r: Record<string, unknown> }[]
    >`select export_my_data(${TG.amal}::bigint) as r`;
    const data = (exported?.r.data ?? exported?.r) as Record<string, unknown>;
    const text = JSON.stringify(data);
    expect(text).toContain("mobilityRoutines");
    expect(text).toContain("managedDependents");
    expect(text).toContain("سارة");

    const [erased] = await sql<
      { r: { ok: boolean; receipt: { erased: Record<string, number> } } }[]
    >`
      select erase_my_account(${TG.amal}::bigint) as r
    `;
    expect(erased?.r.ok).toBe(true);
    expect(erased?.r.receipt.erased.managedDependents).toBe(1);
    expect(erased?.r.receipt.erased.mobilityRoutines).toBeGreaterThan(0);
    const left = await sql`
      select 1 from mobility_routines where owner_user_id = ${ids.amal}
      union all select 1 from managed_dependents where guardian_user_id = ${ids.amal}
    `;
    expect(left.length).toBe(0);
  });
});
