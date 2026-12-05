/**
 * الغرض: `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّةُ في المحادثةِ المباشرة على قاعدةٍ حقيقيّة:
 *   ــ كلُّ فعلٍ من صاحبِه وحدَه، ورفضُه لغيرِه؛ ولا `day.complete` ولا `link` على بطاقةِ اليوم.
 *   ــ `already` قبلَ فحصِ الانتهاء: إعادةُ الإلغاءِ أو «لن أحضر» أو الاعتذار نجاحٌ بلا كتابةٍ ولا إشعارٍ مكرَّر.
 *   ــ التسابق: إلغاءٌ مقابلَ تأكيد، واعتذارٌ مقابلَ تأكيد، وإلغاءانِ متزامنان ⇒ كتابةٌ واحدة.
 *   ــ الحظرُ في كلِّ اتّجاهٍ قبلَ القراءةِ وبينَ القراءةِ والفعل، والحسابُ المحجوبُ والممحوّ، والخروجُ من الدائرة،
 *      وإيقافُ الجدولِ وإنهاؤه، وما بعدَ نهايةِ النافذة، وIDOR ⇒ `CARD_NOT_FOUND` حرفًا كبطاقةٍ معدومة.
 *   ــ طلبٌ بسائقٍ آخرَ لا يظهر، والسائقُ المعتذرُ لا يرى طلبَ البديلِ ولا شيئًا منه.
 *   ــ الربطُ والاستردادُ بعدَ نهايةِ النافذةِ كـ`WR-68/69` حرفًا.
 *   ــ الصلاحيّات: لا تنفيذَ لـ`public`/`anon`/`authenticated`.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
  type DirectCardActionRequest,
  parseCardActionRequest,
} from "../../packages/domain/direct-cards/index.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createDirectCardsStore } from "../../packages/infrastructure/direct-cards/store.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const CITY_CODE = "wr75c";

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = {
  amal: 991_750_001, // مالكةُ الجدولِ وراكبةُ الغرفة
  khalid: 991_750_002, // سائقُ الجدولِ وسائقُ الغرفة
  badr: 991_750_003, // راكبٌ آخرُ له غرفةٌ مع خالد (IDOR)
  omar: 991_750_004, // سائقٌ آخر (طلبُ البديل)
} as const;
type Who = keyof typeof TG;
const PICKUP = "SRID=4326;POINT(39.2 21.5)";

let sql: Sql;
let sql2: Sql;
let cityId = "";
let circleId = "";
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;
const drivers = {} as Partial<Record<Who, string>>;
let threadAmal = "";
let threadBadr = "";

type Json = Record<string, unknown>;
const ghost = () => crypto.randomUUID();
const NONE = { ok: false, reason: "CARD_NOT_FOUND" };

async function one(db: Sql, text: string, params: readonly unknown[]): Promise<Json> {
  const rows = await db.unsafe<{ r: Json }[]>(text, params as never[]);
  return rows[0]?.r ?? {};
}

async function insertUser(who: Who, role: string, name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${TG[who]}, ${cityId}, ${role}, ${name}, 'ar') returning id`;
  if (row === undefined) throw new Error("users");
  return row.id;
}

async function riderOf(who: Who): Promise<string> {
  const [r] = await sql<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${cityId}, ${ids[who]})
    on conflict (user_id) do update set user_id = excluded.user_id returning id`;
  return r?.id ?? "";
}

async function insertOrder(who: Who, status: string, driver: Who | null = null): Promise<string> {
  const rider = await riderOf(who);
  const assigned = driver === null ? null : (drivers[driver] ?? null);
  const [o] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since,
                        assigned_driver_id)
    values (${cityId}, ${rider}, 'transport', ${status}::order_status, ${PICKUP}::geography, 0, now(),
            ${assigned}::uuid)
    returning id`;
  if (o === undefined) throw new Error("orders");
  return o.id;
}

async function insertThread(rider: Who, driver: Who): Promise<string> {
  const anchor = await insertOrder(rider, "completed", driver);
  const [t] = await sql<{ id: string }[]>`
    insert into direct_threads (city_id, rider_user_id, driver_id, driver_user_id, anchor_order_id, started_at)
    values (${cityId}, ${ids[rider]}, ${drivers[driver] ?? null}, ${ids[driver]}, ${anchor}, now())
    returning id`;
  if (t === undefined) throw new Error("direct_threads");
  return t.id;
}

async function view(who: Who, thread: string, db: Sql = sql): Promise<Json> {
  return one(db, "select direct_cards_view($1::bigint, $2::uuid) as r", [TG[who], thread]);
}

interface Act {
  readonly type?: "routine_day" | "move_order";
  readonly ref: string;
  readonly action: string;
  readonly expected?: string | null;
  readonly reason?: string;
  readonly order?: string;
}

/** الفعلُ كما تناديه البوّابة (عبرَ المخزن)، والجوابُ الخامُ للمقارنةِ الحرفيّة. */
async function act(who: Who, thread: string, a: Act, db: Sql = sql): Promise<Json> {
  const body: Json = {
    type: a.type ?? "routine_day",
    ref: a.ref,
    action: a.action,
    expected_state: a.expected ?? null,
    client_action_id: `t-${crypto.randomUUID()}`,
  };
  if (a.reason !== undefined) body.reason = a.reason;
  if (a.order !== undefined) body.order_id = a.order;
  const request = parseCardActionRequest(body) as DirectCardActionRequest;
  if (request === null) throw new Error(`طلبٌ غيرُ صالح: ${JSON.stringify(body)}`);
  const result = await createDirectCardsStore(db).command(String(TG[who]), thread, request);
  if (!result.ok) throw new Error("store");
  return result.value as Json;
}

async function mobility(who: Who, command: string, args: Json): Promise<Json> {
  return one(sql, "select mobility_command($1::uuid, $2::text, $3::text::jsonb) as r", [
    ids[who],
    command,
    JSON.stringify(args),
  ]);
}

async function createRoutine(): Promise<string> {
  const r = await mobility("amal", "routine.create", {
    circle_id: circleId,
    label: "مدرسة سارة",
    pickup: { lat: 21.5, lng: 39.2, label: "البيت" },
    dropoff: { lat: 21.6, lng: 39.1, label: "المدرسة" },
    weekdays: 127,
    pickup_time: "06:45",
    window_minutes: 30,
    driver_code: codes.khalid,
    passengers: [{ self: true }],
  });
  if (typeof r.routine_id !== "string") throw new Error(`routine.create: ${JSON.stringify(r)}`);
  return r.routine_id;
}

/** يومُ اليومِ بنافذةٍ تبدأُ بعدَ `startIn` دقيقةً وحالةٍ معلومة — بذرٌ لا يمرُّ بالمنتج. */
async function seedToday(
  routine: string,
  startIn: number,
  state = "CHECKIN_OPEN",
  present: boolean | null = null,
) {
  await sql`select mobility_materialize_today(${ids.amal}::uuid)`;
  const [row] = await sql<{ id: string }[]>`
    update mobility_routine_days
       set window_start = now() + make_interval(mins => ${startIn}),
           window_end = now() + make_interval(mins => ${startIn + 30}),
           state = ${state}, present = ${present}, reason = null, move_order_id = null
     where routine_id = ${routine} and service_date = (now() at time zone 'Asia/Riyadh')::date
    returning id`;
  if (row === undefined) throw new Error("لا يومَ لليوم");
  return row.id;
}

async function dayRow(day: string) {
  const [row] = await sql<
    {
      state: string;
      present: boolean | null;
      reason: string | null;
      updated_at: Date;
      move_order_id: string | null;
    }[]
  >`select state, present, reason, updated_at, move_order_id from mobility_routine_days where id = ${day}`;
  if (row === undefined) throw new Error("day");
  return row;
}

async function apologyNotices(day: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from notification_outbox
     where kind = 'mobility_driver_apology' and payload->>'day_id' = ${day}`;
  return row?.n ?? -1;
}

async function block(a: Who, b: Who) {
  const r = await one(
    sql,
    "select network_command($1::uuid, 'relationship.set', $2::text::jsonb) as r",
    [ids[a], JSON.stringify({ wasla_code: codes[b], state: "blocked" })],
  );
  if (r.ok !== true) throw new Error(`block: ${JSON.stringify(r)}`);
}

function cardsOf(v: Json): Json[] {
  return (v.cards as Json[] | undefined) ?? [];
}

function routineCard(v: Json): Json | undefined {
  return cardsOf(v).find((c) => c.type === "routine_day");
}

async function cleanup(): Promise<void> {
  if (cityId === "") return;
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from circle_consent_log where city_id = ${cityId}`;
  });
  await sql`delete from notification_outbox where city_id = ${cityId}`;
  await sql`delete from trip_status_viewers where city_id = ${cityId}`;
  await sql`delete from mobility_routine_days where city_id = ${cityId}`;
  await sql`delete from direct_threads where city_id = ${cityId}`;
  await sql`delete from orders where city_id = ${cityId}`;
  await sql`delete from mobility_routine_passengers where city_id = ${cityId}`;
  await sql`delete from mobility_routines where city_id = ${cityId}`;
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
    on conflict (circle_id, member_user_id) do update set status = 'active', joined_at = now(), expires_at = null`;
}

/** حالةٌ نظيفةٌ لكلِّ حالة: لا حظر، والحساباتُ سليمة، والعضويّةُ قائمة، ولا جدولَ ولا طلبَ غيرُ المرساة. */
async function reset() {
  await sql`delete from network_relationships where city_id = ${cityId}`;
  await sql`update users set is_blocked = false, erased_at = null, telegram_id = abs(telegram_id),
              full_name = coalesce(full_name, 'مستعاد') where city_id = ${cityId}`;
  await sql`delete from notification_outbox where city_id = ${cityId}`;
  await sql`delete from mobility_routine_days where city_id = ${cityId}`;
  await sql`delete from mobility_routine_passengers where city_id = ${cityId}`;
  await sql`delete from mobility_routines where city_id = ${cityId}`;
  await sql`delete from orders o where o.city_id = ${cityId} and o.status <> 'completed'`;
  // المرساةُ وما اكتملَ قديمانِ فلا يصيرانِ مرشَّحَي استردادٍ (`created_at >= day.updated_at - 5m`).
  await sql`update orders set created_at = now() - interval '1 day' where city_id = ${cityId}`;
  for (const who of ["khalid", "badr"] as Who[]) await addMember(who);
}

describeIf("WR-75 البطاقاتُ التنفيذيّةُ في المحادثةِ المباشرة — قاعدةٌ حقيقيّة", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL ?? "" });
    sql2 = createSql({ connectionString: DATABASE_URL ?? "" });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${CITY_CODE}, 'مدينة اختبار WR-75', 'WR-75 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id`;
    if (city === undefined) throw new Error("city");
    cityId = city.id;
    await cleanup();
    ids.amal = await insertUser("amal", "rider", "أمل السالم");
    ids.khalid = await insertUser("khalid", "driver", "خالد العتيبي");
    ids.badr = await insertUser("badr", "rider", "بدر");
    ids.omar = await insertUser("omar", "driver", "عمر");
    for (const who of ["khalid", "omar"] as Who[]) {
      const [d] = await sql<{ id: string }[]>`
        insert into drivers (city_id, user_id, verification_status)
        values (${cityId}, ${ids[who]}, 'verified'::verification_status) returning id`;
      drivers[who] = d?.id ?? "";
    }
    for (const who of Object.keys(TG) as Who[]) {
      const [c] = await sql<{ c: string }[]>`
        select wasla_code as c from wasla_identities where user_id = ${ids[who]}`;
      codes[who] = c?.c ?? "";
    }
    const [circle] = await sql<{ id: string }[]>`
      insert into circles (owner_user_id, city_id, name) values (${ids.amal}, ${cityId}, 'العائلة')
      returning id`;
    circleId = circle?.id ?? "";
    threadAmal = await insertThread("amal", "khalid");
    threadBadr = await insertThread("badr", "khalid");
  });

  beforeEach(async () => {
    await reset();
  });

  afterAll(async () => {
    await cleanup();
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from cities where code = ${CITY_CODE}`;
    await sql.end();
    await sql2.end();
  });

  it("الدالّتانِ لدورِ الخدمةِ وحدَه: لا تنفيذَ لـpublic/anon/authenticated", async () => {
    for (const fn of [
      "direct_cards_view(bigint, uuid)",
      "direct_card_command(bigint, uuid, text, uuid, text, text, jsonb)",
    ]) {
      const [row] = await sql<{ anon: boolean; auth: boolean; svc: boolean; pub: boolean }[]>`
        select has_function_privilege('anon', ${fn}, 'execute') as anon,
               has_function_privilege('authenticated', ${fn}, 'execute') as auth,
               has_function_privilege('service_role', ${fn}, 'execute') as svc,
               exists (select 1 from information_schema.routine_privileges
                        where grantee = 'PUBLIC' and specific_name like split_part(${fn}, '(', 1) || '%') as pub`;
      expect({ fn, ...row }).toEqual({ fn, anon: false, auth: false, svc: true, pub: false });
    }
  });

  it("بطاقةُ اليوم: المالكُ يرى أفعالَه والسائقُ أفعالَه، ولا complete ولا link", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30);
    const owner = await view("amal", threadAmal);
    expect(owner).toMatchObject({ ok: true, role: "rider" });
    expect(routineCard(owner)).toMatchObject({
      type: "routine_day",
      ref: day,
      state: "CHECKIN_OPEN",
      actions: ["day.checkin_present", "day.checkin_absent", "day.cancel"],
    });
    const driver = await view("khalid", threadAmal);
    expect(routineCard(driver)).toMatchObject({ ref: day, actions: ["day.apologize"] });
    for (const v of [owner, driver]) {
      const text = JSON.stringify(v);
      expect(text).not.toContain("day.complete");
      expect(text).not.toContain("link_move_order");
    }
  });

  it("كلُّ فعلٍ من صاحبِه، ورفضُه لغيرِه بلا كتابة", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30);
    expect(
      await act("khalid", threadAmal, {
        ref: day,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "x",
      }),
    ).toEqual({ ok: false, reason: "ACTION_NOT_ALLOWED" });
    expect(
      await act("khalid", threadAmal, {
        ref: day,
        action: "day.checkin_present",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual({ ok: false, reason: "ACTION_NOT_ALLOWED" });
    expect(
      await act("amal", threadAmal, { ref: day, action: "day.confirm", expected: "CHECKIN_OPEN" }),
    ).toEqual({ ok: false, reason: "ACTION_NOT_ALLOWED" });
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.apologize",
        expected: "CHECKIN_OPEN",
        reason: "x",
      }),
    ).toEqual({ ok: false, reason: "ACTION_NOT_ALLOWED" });
    expect((await dayRow(day)).state).toBe("CHECKIN_OPEN");

    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.checkin_present",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual({ ok: true, outcome: "done", state: "CHECKIN_OPEN", present: true });
    expect(routineCard(await view("khalid", threadAmal))?.actions).toEqual([
      "day.confirm",
      "day.apologize",
    ]);
    expect(
      await act("khalid", threadAmal, {
        ref: day,
        action: "day.confirm",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual({ ok: true, outcome: "done", state: "DRIVER_CONFIRMED", present: true });
    expect(
      await act("khalid", threadAmal, {
        ref: day,
        action: "day.confirm",
        expected: "CHECKIN_OPEN",
      }),
    ).toMatchObject({ ok: true, outcome: "already" });
  });

  it("already: إعادةُ الإلغاءِ و«لن أحضر» والاعتذارِ بلا كتابةٍ ولا إشعارٍ مكرَّر — حتّى في حالةٍ منتهية", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30);
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "مريضة",
      }),
    ).toMatchObject({ ok: true, outcome: "done", state: "CANCELLED_WITH_REASON" });
    const after = await dayRow(day);
    const again = await act("amal", threadAmal, {
      ref: day,
      action: "day.cancel",
      expected: "CHECKIN_OPEN",
      reason: "مريضة",
    });
    expect(again).toMatchObject({ ok: true, outcome: "already", state: "CANCELLED_WITH_REASON" });
    expect((await dayRow(day)).updated_at.getTime()).toBe(after.updated_at.getTime());
    // سببٌ آخرُ ليسَ «الفعلَ نفسَه»: تغيّرت الحالةُ ولا كتابة.
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "غير",
      }),
    ).toMatchObject({ ok: false, reason: "STATE_CHANGED", state: "CANCELLED_WITH_REASON" });

    const absentDay = await seedToday(routine, 30);
    expect(
      await act("amal", threadAmal, {
        ref: absentDay,
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toMatchObject({ ok: true, outcome: "done", state: "SKIPPED" });
    const skipped = await dayRow(absentDay);
    expect(
      await act("amal", threadAmal, {
        ref: absentDay,
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toMatchObject({ ok: true, outcome: "already", state: "SKIPPED" });
    expect((await dayRow(absentDay)).updated_at.getTime()).toBe(skipped.updated_at.getTime());

    const sorryDay = await seedToday(routine, 30, "DRIVER_CONFIRMED", true);
    expect(
      await act("khalid", threadAmal, {
        ref: sorryDay,
        action: "day.apologize",
        expected: "DRIVER_CONFIRMED",
        reason: "عطل",
      }),
    ).toMatchObject({ ok: true, outcome: "done", state: "HANDED_OFF_TO_MOVE" });
    for (let i = 0; i < 3; i += 1) {
      expect(
        await act("khalid", threadAmal, {
          ref: sorryDay,
          action: "day.apologize",
          expected: "DRIVER_CONFIRMED",
          reason: "عطل",
        }),
      ).toMatchObject({ ok: true, outcome: "already" });
    }
    expect(await apologyNotices(sorryDay)).toBe(1);
  });

  it("STATE_CHANGED: الحالةُ التي رآها العميلُ تغيّرت ⇒ لا كتابةَ والحالةُ الحاليّة", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30, "DRIVER_CONFIRMED", true);
    const before = await dayRow(day);
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual({ ok: false, reason: "STATE_CHANGED", state: "DRIVER_CONFIRMED", present: true });
    expect((await dayRow(day)).updated_at.getTime()).toBe(before.updated_at.getTime());
  });

  it("التسابق: إلغاءٌ مقابلَ تأكيد، واعتذارٌ مقابلَ تأكيد، وإلغاءانِ متزامنان ⇒ كتابةٌ واحدة", async () => {
    const routine = await createRoutine();
    const a = await seedToday(routine, 30, "CHECKIN_OPEN", true);
    const [cancel, confirm] = await Promise.all([
      act(
        "amal",
        threadAmal,
        { ref: a, action: "day.cancel", expected: "CHECKIN_OPEN", reason: "سفر" },
        sql,
      ),
      act("khalid", threadAmal, { ref: a, action: "day.confirm", expected: "CHECKIN_OPEN" }, sql2),
    ]);
    const done = [cancel, confirm].filter((r) => r.outcome === "done");
    expect(done).toHaveLength(1);
    expect([cancel, confirm].filter((r) => r.reason === "STATE_CHANGED")).toHaveLength(1);

    const b = await seedToday(routine, 30, "CHECKIN_OPEN", true);
    const [sorry, confirm2] = await Promise.all([
      act(
        "khalid",
        threadAmal,
        { ref: b, action: "day.apologize", expected: "CHECKIN_OPEN", reason: "عطل" },
        sql,
      ),
      act("khalid", threadAmal, { ref: b, action: "day.confirm", expected: "CHECKIN_OPEN" }, sql2),
    ]);
    expect([sorry, confirm2].filter((r) => r.outcome === "done")).toHaveLength(1);
    expect([sorry, confirm2].filter((r) => r.reason === "STATE_CHANGED")).toHaveLength(1);
    expect(await apologyNotices(b)).toBeLessThanOrEqual(1);

    const c = await seedToday(routine, 30);
    const twice = await Promise.all([
      act(
        "amal",
        threadAmal,
        { ref: c, action: "day.cancel", expected: "CHECKIN_OPEN", reason: "سفر" },
        sql,
      ),
      act(
        "amal",
        threadAmal,
        { ref: c, action: "day.cancel", expected: "CHECKIN_OPEN", reason: "سفر" },
        sql2,
      ),
    ]);
    expect(twice.map((r) => r.outcome).sort()).toEqual(["already", "done"]);
  });

  it("الحظرُ في كلِّ اتّجاه — قبلَ القراءةِ وبينَ القراءةِ والفعل — كبطاقةٍ معدومةٍ حرفًا، ويوقفُ الإعادة", async () => {
    for (const [a, b] of [
      ["amal", "khalid"],
      ["khalid", "amal"],
    ] as [Who, Who][]) {
      await reset();
      const routine = await createRoutine();
      const day = await seedToday(routine, 30);
      expect(
        await act("amal", threadAmal, {
          ref: day,
          action: "day.cancel",
          expected: "CHECKIN_OPEN",
          reason: "سفر",
        }),
      ).toMatchObject({ outcome: "done" });
      const seen = await view("khalid", threadAmal);
      expect(routineCard(seen)).toBeUndefined();
      await block(a, b);
      for (const who of ["amal", "khalid"] as Who[]) {
        expect(await view(who, threadAmal)).toEqual(await view(who, ghost()));
        expect(await view(who, threadAmal)).toEqual(NONE);
      }
      // إعادةُ فعلٍ ناجحٍ بعدَ الحظر: لا `already`.
      expect(
        await act("amal", threadAmal, {
          ref: day,
          action: "day.cancel",
          expected: "CHECKIN_OPEN",
          reason: "سفر",
        }),
      ).toEqual(NONE);
      expect(
        await act("amal", ghost(), {
          ref: day,
          action: "day.cancel",
          expected: "CHECKIN_OPEN",
          reason: "سفر",
        }),
      ).toEqual(NONE);
    }

    // بينَ القراءةِ والفعل.
    await reset();
    const routine = await createRoutine();
    const day = await seedToday(routine, 30);
    expect(routineCard(await view("amal", threadAmal))?.ref).toBe(day);
    await block("khalid", "amal");
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual(NONE);
    expect((await dayRow(day)).state).toBe("CHECKIN_OPEN");
  });

  it("الحسابُ المحجوبُ على المنصّةِ أو الممحوّ ⇒ لا بطاقةَ ولا فعل", async () => {
    for (const column of ["is_blocked", "erased_at"] as const) {
      for (const who of ["amal", "khalid"] as Who[]) {
        await reset();
        const routine = await createRoutine();
        const day = await seedToday(routine, 30);
        if (column === "is_blocked")
          await sql`update users set is_blocked = true where id = ${ids[who]}`;
        // المحوُ كما يتركُه `erase_*`: لا هويّة، ورقمُ تيليجرام سالب.
        else
          await sql`update users set erased_at = now(), full_name = null, telegram_id = -telegram_id
                     where id = ${ids[who]}`;
        for (const viewer of ["amal", "khalid"] as Who[]) {
          expect(await view(viewer, threadAmal)).toEqual(NONE);
        }
        expect(
          await act("amal", threadAmal, {
            ref: day,
            action: "day.checkin_absent",
            expected: "CHECKIN_OPEN",
          }),
        ).toEqual(NONE);
        expect(
          await act("khalid", threadAmal, {
            ref: day,
            action: "day.apologize",
            expected: "CHECKIN_OPEN",
            reason: "x",
          }),
        ).toEqual(NONE);
      }
    }
  });

  it("الخروجُ من الدائرةِ وإيقافُ الجدولِ وإنهاؤه ⇒ لا بطاقةَ ولا فعل", async () => {
    let routine = await createRoutine();
    let day = await seedToday(routine, 30);
    await sql`delete from circle_members where circle_id = ${circleId} and member_user_id = ${ids.khalid}`;
    expect(routineCard(await view("amal", threadAmal))).toBeUndefined();
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual(NONE);

    for (const command of ["routine.pause", "routine.end"]) {
      await reset();
      routine = await createRoutine();
      day = await seedToday(routine, 30);
      expect(await mobility("amal", command, { routine_id: routine })).toEqual({ ok: true });
      expect(routineCard(await view("amal", threadAmal))).toBeUndefined();
      expect(routineCard(await view("khalid", threadAmal))).toBeUndefined();
      expect(
        await act("khalid", threadAmal, {
          ref: day,
          action: "day.apologize",
          expected: "CHECKIN_OPEN",
          reason: "x",
        }),
      ).toEqual(NONE);
    }
  });

  it("بعدَ نهايةِ النافذة: لا بطاقةَ ولا فعلٌ جديد، والإعادةُ `already`", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30);
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "سفر",
      }),
    ).toMatchObject({ outcome: "done" });
    await sql`update mobility_routine_days set window_start = now() - interval '2 hours',
                window_end = now() - interval '1 hour' where id = ${day}`;
    expect(
      await act("amal", threadAmal, {
        ref: day,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "سفر",
      }),
    ).toMatchObject({ ok: true, outcome: "already" });

    const late = await seedToday(routine, 30);
    await sql`update mobility_routine_days set window_start = now() - interval '2 hours',
                window_end = now() - interval '1 hour' where id = ${late}`;
    expect(routineCard(await view("amal", threadAmal))).toBeUndefined();
    // القراءةُ طوَت اليومَ (`SKIPPED`)؛ يُعادُ مفتوحًا بعدَ النافذةِ ليُقاسَ حكمُ الفعلِ وحدَه.
    await sql`update mobility_routine_days set state = 'CHECKIN_OPEN', present = null where id = ${late}`;
    expect(
      await act("amal", threadAmal, {
        ref: late,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "سفر",
      }),
    ).toEqual(NONE);
    expect((await dayRow(late)).state).toBe("CHECKIN_OPEN");
  });

  it("IDOR: مرجعُ زوجٍ آخرَ أو غرفةٌ لستُ طرفًا فيها ⇒ كبطاقةٍ معدومة", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30);
    // بدر طرفٌ في غرفتِه مع خالد، والمرجعُ يومُ أمل.
    expect(
      await act("badr", threadBadr, {
        ref: day,
        action: "day.cancel",
        expected: "CHECKIN_OPEN",
        reason: "x",
      }),
    ).toEqual(NONE);
    expect(routineCard(await view("badr", threadBadr))).toBeUndefined();
    // خالد عبرَ غرفةِ بدر على يومِ أمل.
    expect(
      await act("khalid", threadBadr, {
        ref: day,
        action: "day.apologize",
        expected: "CHECKIN_OPEN",
        reason: "x",
      }),
    ).toEqual(NONE);
    // أمل في غرفةِ بدر: ليست طرفًا.
    expect(await view("amal", threadBadr)).toEqual(NONE);
    expect(
      await act("amal", threadBadr, {
        ref: day,
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual(NONE);
    expect(
      await act("amal", threadAmal, {
        ref: ghost(),
        action: "day.checkin_absent",
        expected: "CHECKIN_OPEN",
      }),
    ).toEqual(NONE);
    expect((await dayRow(day)).state).toBe("CHECKIN_OPEN");
  });

  it("بطاقةُ الطلب (٢أ): طلبٌ قائمٌ بينَ الطرفينِ بالضبط، وطلبٌ بسائقٍ آخرَ لا يظهر، ولا فعلَ عليها", async () => {
    const mine = await insertOrder("amal", "matched", "khalid");
    const other = await insertOrder("amal", "in_progress", "omar");
    const done = await insertOrder("amal", "completed", "khalid");
    for (const who of ["amal", "khalid"] as Who[]) {
      const cards = cardsOf(await view(who, threadAmal)).filter((c) => c.type === "move_order");
      expect(cards).toEqual([
        {
          type: "move_order",
          source: "order",
          ref: mine,
          order: expect.objectContaining({ order_id: mine, status: "matched" }),
          actions: [],
        },
      ]);
      const text = JSON.stringify(await view(who, threadAmal));
      expect(text).not.toContain(other);
      expect(text).not.toContain(done);
    }
    expect(
      await act("amal", threadAmal, {
        type: "move_order",
        ref: mine,
        action: "day.recover_move_order",
      }),
    ).toEqual(NONE);
    expect(cardsOf(await view("badr", threadBadr)).filter((c) => c.type === "move_order")).toEqual(
      [],
    );
  });

  it("بطاقةُ البديل (٢ب): للمالكِ وحدَه، والسائقُ المعتذرُ لا يرى منها شيئًا", async () => {
    const routine = await createRoutine();
    const day = await seedToday(routine, 30, "DRIVER_CONFIRMED", true);
    expect(
      await act("khalid", threadAmal, {
        ref: day,
        action: "day.apologize",
        expected: "DRIVER_CONFIRMED",
        reason: "عطل",
      }),
    ).toMatchObject({ outcome: "done" });
    const owner = cardsOf(await view("amal", threadAmal)).filter((c) => c.type === "move_order");
    expect(owner).toEqual([
      expect.objectContaining({
        source: "handoff",
        ref: day,
        order: null,
        actions: ["day.recover_move_order"],
      }),
    ]);

    // طلبُ البديلِ بسائقٍ آخر — ويُستردُّ من البطاقة.
    const substitute = await insertOrder("amal", "matched", "omar");
    expect(
      await act("amal", threadAmal, {
        type: "move_order",
        ref: day,
        action: "day.recover_move_order",
      }),
    ).toMatchObject({ ok: true, outcome: "done", order_id: substitute });
    expect(
      await act("amal", threadAmal, {
        type: "move_order",
        ref: day,
        action: "day.recover_move_order",
      }),
    ).toMatchObject({ ok: true, outcome: "already", order_id: substitute });
    const linked = cardsOf(await view("amal", threadAmal)).find((c) => c.source === "handoff");
    expect(linked).toMatchObject({
      order: { order_id: substitute, status: "matched" },
      actions: [],
    });

    const driverView = await view("khalid", threadAmal);
    const text = JSON.stringify(driverView);
    expect(text).not.toContain(substitute);
    expect(text).not.toContain("handoff");
    expect(text).not.toContain(drivers.omar ?? "-");
    expect(routineCard(driverView)).toMatchObject({ state: "HANDED_OFF_TO_MOVE", actions: [] });
    // فعلُ السائقِ على بطاقةِ البديلِ كبطاقةٍ معدومة.
    for (const action of ["day.recover_move_order", "day.link_move_order"]) {
      const r = await act("khalid", threadAmal, {
        type: "move_order",
        ref: day,
        action,
        ...(action === "day.link_move_order" ? { order: substitute } : {}),
      });
      expect(r).toEqual(NONE);
    }
  });

  it("الربطُ والاستردادُ بعدَ نهايةِ النافذةِ كـWR-68/69 حرفًا (لا قيدَ نافذةٍ جديد)", async () => {
    const routine = await createRoutine();
    const viaCard = await seedToday(routine, 30, "DRIVER_CONFIRMED", true);
    await act("khalid", threadAmal, {
      ref: viaCard,
      action: "day.apologize",
      expected: "DRIVER_CONFIRMED",
      reason: "عطل",
    });
    const first = await insertOrder("amal", "searching");
    const second = await insertOrder("amal", "searching");
    await sql`update mobility_routine_days set window_start = now() - interval '2 hours',
                window_end = now() - interval '1 hour' where id = ${viaCard}`;

    // البطاقةُ ما زالت للمالكِ بعدَ النافذة.
    expect(cardsOf(await view("amal", threadAmal)).find((c) => c.source === "handoff")?.ref).toBe(
      viaCard,
    );
    const recovered = await act("amal", threadAmal, {
      type: "move_order",
      ref: viaCard,
      action: "day.recover_move_order",
    });
    expect(recovered).toMatchObject({ ok: true, outcome: "choose" });
    const direct = await mobility("amal", "day.recover_move_order", { day_id: viaCard });
    expect(recovered).toEqual(direct);

    const linked = await act("amal", threadAmal, {
      type: "move_order",
      ref: viaCard,
      action: "day.link_move_order",
      order: second,
    });
    expect(linked).toMatchObject({ ok: true, outcome: "done", order_id: second });
    expect((await dayRow(viaCard)).move_order_id).toBe(second);
    // الطلبُ الآخرُ لا يستبدلُه — كما `WR-68`.
    expect(
      await act("amal", threadAmal, {
        type: "move_order",
        ref: viaCard,
        action: "day.link_move_order",
        order: first,
      }),
    ).toEqual(await mobility("amal", "day.link_move_order", { day_id: viaCard, order_id: first }));
  });
});
