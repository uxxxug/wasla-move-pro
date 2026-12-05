/**
 * الغرض: `WR-72` (ADR 0334) — إخضاعُ المحادثةِ المباشرةِ (`/v1/direct/*`) للحظرِ في شبكةِ الثقة، على قاعدةٍ حقيقيّة:
 *   ــ الحظرُ في أيِّ اتّجاهٍ يمنعُ القراءةَ والكتابةَ والحذفَ والتعليمَ مقروءًا والحضورَ والمكالمة، ويُخفي الغرفةَ من
 *      القائمتين، والردُّ مطابقٌ حرفًا لردِّ غرفةٍ غيرِ موجودة (No Block Oracle).
 *   ــ الحظرُ يُنهي المكالمةَ الحيّةَ ويُلغي الإشعاراتِ المعلّقةَ **داخلَ معاملتِه**، ولا إشعارَ جديدٌ بعدَه.
 *   ــ رفعُ الحظرِ يُعيدُ الرسائلَ السابقةَ بقواعدِ العلاقةِ نفسِها، بلا مكالمةٍ ولا إشعاراتٍ ملغاة.
 *   ــ التنزيلُ يحملُ رسائلَ صاحبِه المباشرةَ وحدَها.
 *   ــ التزامنُ: الحظرُ مقابلَ الإرسالِ وبدءِ المكالمةِ والحضور.
 *   ــ قواعدُ العلاقةِ القائمةُ (الراكبُ يبدأ، والسائقُ من طلبٍ أُسنِد، ونوافذُ الردِّ والطريق) كما هي.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createDirectBlockEndedCallsReader } from "../../packages/infrastructure/messaging/direct-chat-store.ts";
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
  reem: 991_720_001, // راكبةٌ جمعَها بفهدٍ طلبٌ مكتمل
  lina: 991_720_002, // راكبةٌ ثانيةٌ لفهد (غرفةٌ شاهدةٌ لا تُمَسّ)
  zaid: 991_720_003, // راكبٌ بلا طلبٍ مُسنَد
  fahd: 991_720_004, // السائق
} as const;
type Who = keyof typeof TG;
const PICKUP = "SRID=4326;POINT(39.1728 21.5433)";

let sql: Sql;
let sql2: Sql;
let cityId: CityId;
let city: ActiveCityHandle | undefined;
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;
const riderRow = {} as Partial<Record<Who, string>>;
let driverId = "";
let orderReem = "";
let orderLina = "";
let orderZaid = "";
const orders: string[] = [];

type Json = Record<string, unknown>;

async function q(text: string, params: readonly unknown[], db: Sql = sql): Promise<Json> {
  const rows = await db.unsafe(text, params as never[]);
  return (rows[0]?.r ?? {}) as Json;
}

const ghost = () => crypto.randomUUID();

/** دوالُّ المحادثةِ المباشرةِ بتواقيعِها كما تناديها البوّابة. */
const D = {
  page: (w: Who, t: string, db?: Sql) =>
    q(
      "select list_direct_messages_page($1::bigint, $2::uuid, null, null, 60) as r",
      [TG[w], t],
      db,
    ),
  post: (w: Who, t: string, body: string, cid: string = ghost(), db?: Sql) =>
    q(
      "select post_direct_message($1::bigint, $2::uuid, $3::uuid, $4) as r",
      [TG[w], t, cid, body],
      db,
    ),
  kind: (w: Who, t: string, kind: string) =>
    q("select post_direct_message_kind($1::bigint, $2::uuid, $3::uuid, $4, null, null) as r", [
      TG[w],
      t,
      ghost(),
      kind,
    ]),
  reply: (w: Who, t: string, body: string, seq: number, cid: string = ghost()) =>
    q("select post_direct_message_reply($1::bigint, $2::uuid, $3::uuid, $4, $5::bigint) as r", [
      TG[w],
      t,
      cid,
      body,
      seq,
    ]),
  read: (w: Who, t: string, seq: number) =>
    q("select mark_direct_messages_read($1::bigint, $2::uuid, $3::bigint) as r", [TG[w], t, seq]),
  del: (w: Who, t: string, message: string) =>
    q("select delete_direct_message($1::bigint, $2::uuid, $3::uuid) as r", [TG[w], t, message]),
  presence: (w: Who, t: string, active = true, db?: Sql) =>
    q(
      "select touch_direct_chat_presence($1::bigint, $2::uuid, $3::boolean) as r",
      [TG[w], t, active],
      db,
    ),
  callStart: (w: Who, t: string, db?: Sql) =>
    q("select start_direct_call($1::bigint, $2::uuid) as r", [TG[w], t], db),
  callAnswer: (w: Who, t: string, call: string) =>
    q("select answer_direct_call($1::bigint, $2::uuid, $3::uuid) as r", [TG[w], t, call]),
  callEnd: (w: Who, t: string, call: string) =>
    q("select end_direct_call($1::bigint, $2::uuid, $3::uuid, 'hangup') as r", [TG[w], t, call]),
  callGet: (w: Who, t: string) =>
    q("select get_direct_call($1::bigint, $2::uuid) as r", [TG[w], t]),
  setting: (w: Who, t: string, setting: string, enabled: boolean) =>
    q("select set_direct_thread_setting($1::bigint, $2::uuid, $3, $4::boolean) as r", [
      TG[w],
      t,
      setting,
      enabled,
    ]),
  open: (w: Who, order: string | null, driver: string | null, action: string) =>
    q("select rider_direct_thread($1::bigint, $2::uuid, $3::uuid, $4) as r", [
      TG[w],
      order,
      driver,
      action,
    ]),
  riderThreads: (w: Who) => q("select list_rider_direct_threads($1::bigint) as r", [TG[w]]),
  driverClients: (w: Who) => q("select list_driver_direct_clients($1::bigint) as r", [TG[w]]),
  rideDrivers: (w: Who, list: readonly string[]) =>
    q("select list_rider_ride_drivers($1::bigint, $2::uuid[]) as r", [TG[w], list]),
};

async function net(who: Who, state: string, target: Who, db: Sql = sql): Promise<Json> {
  const [row] = await db<{ r: Json }[]>`
    select network_command(${ids[who]}::uuid, 'relationship.set',
      ${JSON.stringify({ wasla_code: codes[target], state })}::text::jsonb) as r`;
  return row?.r ?? {};
}

const block = (who: Who, target: Who, db?: Sql) => net(who, "blocked", target, db);
const unblock = (who: Who, target: Who) => net(who, "none", target);

function itemsOf(list: Json): Json[] {
  return (list.items as Json[] | undefined) ?? [];
}

function threadIds(list: Json): string[] {
  return itemsOf(list).map((i) => String(i.thread_id));
}

async function threadRow(thread: string): Promise<Json> {
  const [row] = await sql<{ j: Json }[]>`
    select to_jsonb(t) - 'rider_active_until' - 'driver_active_until' as j
      from direct_threads t where t.id = ${thread}::uuid`;
  return row?.j ?? {};
}

async function presenceOf(thread: string): Promise<{ rider: unknown; driver: unknown }> {
  const [row] = await sql<{ rider: unknown; driver: unknown }[]>`
    select rider_active_until as rider, driver_active_until as driver
      from direct_threads where id = ${thread}::uuid`;
  return { rider: row?.rider ?? null, driver: row?.driver ?? null };
}

async function messageCount(thread: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from direct_messages where thread_id = ${thread}::uuid`;
  return row?.n ?? -1;
}

async function callRows(thread: string): Promise<Json[]> {
  return sql<Json[]>`
    select id::text, state, outcome from direct_calls where thread_id = ${thread}::uuid order by created_at`;
}

async function outbox(thread: string): Promise<{ key: string; status: string }[]> {
  return sql<{ key: string; status: string }[]>`
    select dedup_key as key, status::text as status from notification_outbox
     where kind = 'order_chat_message' and (payload ->> 'direct_thread_id') = ${thread}
     order by created_at, dedup_key`;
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

async function insertOrder(who: Who, status: "completed" | "searching"): Promise<string> {
  const riderId = await rider(who);
  const driver = status === "completed" ? driverId : null;
  const [o] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since,
                        assigned_driver_id)
    values (${cityId}::uuid, ${riderId}::uuid, 'transport', ${status}::order_status, ${PICKUP}::geography,
            0, now(), ${driver}::uuid)
    returning id`;
  if (o === undefined) throw new Error("orders");
  orders.push(o.id);
  return o.id;
}

async function ourThreads(): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select id::text from direct_threads where driver_user_id = ${ids.fahd}::uuid`;
  return rows.map((r) => r.id);
}

/** حالةٌ نظيفةٌ لكلِّ حالة: لا علاقات، ولا غرفٌ ولا رسائلُ ولا مكالماتٌ ولا إشعارات، والسائقُ متاح. */
async function reset() {
  const everyone = Object.values(ids);
  await sql`delete from network_relationships where owner_user_id = any(${everyone}::uuid[])
              or counterpart_user_id = any(${everyone}::uuid[])`;
  const threads = await ourThreads();
  if (threads.length > 0) {
    await sql`delete from notification_outbox
               where kind = 'order_chat_message' and (payload ->> 'direct_thread_id') = any(${threads}::text[])`;
    await sql`delete from direct_calls where thread_id = any(${threads}::uuid[])`;
    await sql`delete from direct_messages where thread_id = any(${threads}::uuid[])`;
    await sql`delete from direct_threads where id = any(${threads}::uuid[])`;
  }
  await sql`update users set is_blocked = false where id = any(${everyone}::uuid[])`;
  await sql`
    insert into driver_availability (city_id, driver_id, is_available, changed_at)
    values (${cityId}::uuid, ${driverId}::uuid, true, now())
    on conflict (driver_id) do update set is_available = true, changed_at = now()`;
}

/** غرفةٌ بدأتها الراكبة، وفيها رسالةٌ من كلٍّ منهما. */
async function startedThread(who: Who = "reem"): Promise<{ thread: string; mine: string }> {
  const order = who === "reem" ? orderReem : orderLina;
  const opened = await D.open(who, order, null, "favorite");
  if (opened.ok !== true || typeof opened.thread_id !== "string") {
    throw new Error(`open: ${JSON.stringify(opened)}`);
  }
  const thread = opened.thread_id;
  const first = await D.post(who, thread, `مرحبا من ${who}`);
  const mine = String((first.message as Json | undefined)?.id ?? "");
  const answer = await D.post("fahd", thread, `أهلا ${who}`);
  if (first.ok !== true || answer.ok !== true) {
    throw new Error(`post: ${JSON.stringify([first, answer])}`);
  }
  return { thread, mine };
}

beforeAll(async () => {
  if (DATABASE_URL === "") return;
  sql = createSql({ connectionString: DATABASE_URL });
  sql2 = createSql({ connectionString: DATABASE_URL });
  city = await ensureActiveCity(sql);
  cityId = city.cityId as CityId;
  driverId = await seedCapableDriver({
    sql,
    cityId,
    service: "transport",
    telegramId: TG.fahd,
    name: "فهد السائق",
  });
  const [u] = await sql<
    { user_id: string }[]
  >`select user_id from drivers where id = ${driverId}::uuid`;
  ids.fahd = u?.user_id ?? "";
  for (const who of ["reem", "lina", "zaid"] as Who[]) {
    const [row] = await sql<{ id: string }[]>`
      insert into users (city_id, role, telegram_id, full_name, language_code)
      values (${cityId}::uuid, 'rider', ${TG[who]}, ${`${who} الراكبة`}, 'ar')
      on conflict (telegram_id) do update set city_id = excluded.city_id returning id`;
    ids[who] = row?.id ?? "";
  }
  for (const who of Object.keys(TG) as Who[]) {
    const [c] = await sql<{ c: string }[]>`
      select wasla_code as c from wasla_identities where user_id = ${ids[who]}::uuid`;
    codes[who] = c?.c ?? "";
  }
  await reset();
  orderReem = await insertOrder("reem", "completed");
  orderLina = await insertOrder("lina", "completed");
  orderZaid = await insertOrder("zaid", "searching");
});

afterAll(async () => {
  if (DATABASE_URL === "") return;
  await reset();
  const everyone = Object.values(ids);
  await sql`delete from notification_outbox where recipient_user_id = any(${everyone}::uuid[])`;
  if (orders.length > 0) {
    await sql`delete from notification_outbox where order_id = any(${orders}::uuid[])`;
    await sql`delete from orders where id = any(${orders}::uuid[])`;
  }
  await sql`delete from driver_availability where driver_id = ${driverId}::uuid`;
  await sql`delete from driver_capabilities where driver_id = ${driverId}::uuid`;
  await sql`delete from subscriptions where driver_id = ${driverId}::uuid`;
  await sql`delete from drivers where id = ${driverId}::uuid`;
  await sql`delete from audit_log where actor_user_id = any(${everyone}::uuid[])`;
  await sql`delete from riders where user_id = any(${everyone}::uuid[])`;
  await sql`delete from wasla_identities where user_id = any(${everyone}::uuid[])`;
  await sql`delete from users where id = any(${everyone}::uuid[])`;
  if (city !== undefined) await restoreCityBaseline(sql, city);
  await sql.end();
  await sql2.end();
});

/**
 * كلُّ دالّةٍ على الغرفةِ المحظورةِ تُجيبُ حرفًا كما تُجيبُ على غرفةٍ لا وجودَ لها — للطرفين.
 * `mine`: رسالةُ الراكبةِ، تُحذَفُ بمعرّفِها الحقيقيِّ في الغرفتين.
 */
async function expectLikeGhost(who: Who, thread: string, mine: string) {
  const nothing = ghost();
  const call = ghost();
  const cid = ghost();
  const pairs: [string, () => Promise<Json>, () => Promise<Json>][] = [
    ["page", () => D.page(who, thread), () => D.page(who, nothing)],
    [
      "post",
      () => D.post(who, thread, "بعدَ الحظر", cid),
      () => D.post(who, nothing, "بعدَ الحظر", cid),
    ],
    ["reply", () => D.reply(who, thread, "ردّ", 1, cid), () => D.reply(who, nothing, "ردّ", 1, cid)],
    ["read", () => D.read(who, thread, 99), () => D.read(who, nothing, 99)],
    ["delete", () => D.del(who, thread, mine), () => D.del(who, nothing, mine)],
    ["presence", () => D.presence(who, thread), () => D.presence(who, nothing)],
    ["call.start", () => D.callStart(who, thread), () => D.callStart(who, nothing)],
    ["call.answer", () => D.callAnswer(who, thread, call), () => D.callAnswer(who, nothing, call)],
    ["call.end", () => D.callEnd(who, thread, call), () => D.callEnd(who, nothing, call)],
    ["call.get", () => D.callGet(who, thread), () => D.callGet(who, nothing)],
    [
      "setting",
      () => D.setting(who, thread, who === "fahd" ? "accept_offline" : "on_the_way", true),
      () => D.setting(who, nothing, who === "fahd" ? "accept_offline" : "on_the_way", true),
    ],
  ];
  for (const [name, blocked, missing] of pairs) {
    const a = await blocked();
    const b = await missing();
    expect({ name, r: a }).toEqual({ name, r: b });
    expect({ name, ok: a.ok }).toEqual({ name, ok: false });
  }
}

async function blockScenario(blocker: Who, blocked: Who) {
  await reset();
  // شاهدان قبلَ أيِّ غرفة: «سائقو رحلاتي» كما هو لراكبةٍ لم تُراسِل.
  const neverChatted = await D.rideDrivers("reem", [orderReem]);
  const witness = await startedThread("lina");
  const { thread, mine } = await startedThread("reem");
  await D.presence("reem", thread);
  await D.presence("fahd", thread);
  const linaItemBefore = itemsOf(await D.driverClients("fahd")).find(
    (i) => i.thread_id === witness.thread,
  );
  expect(threadIds(await D.riderThreads("reem"))).toContain(thread);
  expect(threadIds(await D.driverClients("fahd"))).toContain(thread);
  const rowBefore = await threadRow(thread);
  const countBefore = await messageCount(thread);

  expect(await block(blocker, blocked)).toMatchObject({ ok: true });

  // الحضورُ («متّصل»/«يكتب…») يُمحى في معاملةِ الحظر.
  expect(await presenceOf(thread)).toEqual({ rider: null, driver: null });

  for (const who of ["reem", "fahd"] as Who[]) await expectLikeGhost(who, thread, mine);

  // لا كتابةَ ولا حذفَ ولا تعليمَ مقروءٍ ولا حضورَ وصلَ القاعدة.
  expect(await messageCount(thread)).toBe(countBefore);
  expect(await threadRow(thread)).toEqual(rowBefore);
  expect(await presenceOf(thread)).toEqual({ rider: null, driver: null });
  expect(await callRows(thread)).toEqual([]);

  // القائمتانِ بلا الغرفة، والغرفةُ الشاهدةُ كما هي حرفًا (لا عدّادَ يتغيّر).
  expect(threadIds(await D.riderThreads("reem"))).not.toContain(thread);
  const clients = await D.driverClients("fahd");
  expect(threadIds(clients)).toEqual([witness.thread]);
  expect(itemsOf(clients)[0]).toEqual(linaItemBefore as Json);
  // «سائقو رحلاتي» كمن لم يُراسِل قطّ.
  expect(await D.rideDrivers("reem", [orderReem])).toEqual(neverChatted);

  // فتحُ الغرفةِ من الطلب أو من السائق كطلبٍ بلا سائق، وإزالةُ المفضّلةِ كمن لا غرفةَ له.
  const noDriver = await D.open("zaid", orderZaid, null, "open");
  expect(await D.open("reem", orderReem, null, "open")).toEqual(noDriver);
  expect(await D.open("reem", orderReem, null, "favorite")).toEqual(noDriver);
  expect(await D.open("reem", null, driverId, "open")).toEqual(noDriver);
  expect(await D.open("reem", null, driverId, "unfavorite")).toEqual(
    await D.open("zaid", null, driverId, "unfavorite"),
  );
  expect(await threadRow(thread)).toEqual(rowBefore);
}

describeIf("WR-72 — المحادثةُ المباشرةُ تخضعُ للحظر", () => {
  it("قواعدُ العلاقةِ القائمةُ كما هي: الراكبُ يبدأ، والسائقُ من طلبٍ أُسنِد، ونوافذُ الردِّ والطريقِ والإتاحة", async () => {
    await reset();
    // السائقُ لا يفتح، والراكبُ بلا طلبٍ مُسنَدٍ لا يفتح.
    expect(await D.open("fahd", orderReem, null, "open")).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    expect(await D.open("zaid", orderZaid, null, "open")).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    expect(await D.open("zaid", null, driverId, "open")).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await D.open("reem", ghost(), null, "open")).toEqual({ ok: false, error: "NOT_FOUND" });

    const opened = await D.open("reem", orderReem, null, "open");
    expect(opened).toMatchObject({ ok: true, state: { my_role: "rider", started: false } });
    const thread = String(opened.thread_id);
    // السائقُ ينتظرُ أن تبدأ الراكبة.
    expect(await D.post("fahd", thread, "قبلَ البدء")).toEqual({
      ok: false,
      error: "CHAT_CLOSED",
      reason: "wait_rider",
    });
    expect(await D.post("reem", thread, "مرحبا")).toMatchObject({ ok: true, status: "added" });
    expect(await D.post("fahd", thread, "أهلا")).toMatchObject({ ok: true, status: "added" });
    // الراكبةُ تُطفئُ «يراسلني متى شاء» (الافتراضُ مفتوح)، ثمَّ تنقضي نافذةُ الردِّ (30 دقيقة) ⇒ مقيّدة.
    expect(await D.setting("reem", thread, "allow_driver_anytime", false)).toMatchObject({
      ok: true,
    });
    await sql`update direct_threads set rider_last_message_at = now() - interval '31 minutes'
               where id = ${thread}::uuid`;
    expect(await D.post("fahd", thread, "متأخّر")).toEqual({
      ok: false,
      error: "CHAT_CLOSED",
      reason: "rider_restricted",
    });
    // «في الطريق» يفتحُها للسائق.
    expect(await D.setting("reem", thread, "on_the_way", true)).toMatchObject({ ok: true });
    expect(await D.post("fahd", thread, "في الطريق")).toMatchObject({ ok: true });
    // لكلِّ طرفٍ إعداداتُه.
    expect(await D.setting("fahd", thread, "allow_driver_anytime", true)).toEqual({
      ok: false,
      error: "SETTING_INVALID",
    });
    expect(await D.setting("reem", thread, "accept_offline", true)).toEqual({
      ok: false,
      error: "SETTING_INVALID",
    });
    // السائقُ غيرُ متاحٍ ولا يستقبل ⇒ الراكبةُ لا تكتب، حتى يقبلَ دونَ اتّصال.
    expect(await D.setting("fahd", thread, "accept_offline", false)).toMatchObject({ ok: true });
    await sql`update driver_availability set is_available = false where driver_id = ${driverId}::uuid`;
    expect(await D.post("reem", thread, "هل أنت متاح؟")).toEqual({
      ok: false,
      error: "CHAT_CLOSED",
      reason: "driver_unavailable",
    });
    expect(await D.setting("fahd", thread, "accept_offline", true)).toMatchObject({ ok: true });
    expect(await D.post("reem", thread, "هل أنت متاح؟")).toMatchObject({ ok: true });
    // `WR-73` (ADR 0335): الوسيطُ صارَ نوعًا مقبولًا، لكن لا رسالةَ وسيطٍ بلا مرفقٍ محجوزٍ للمرسِلِ نفسِه؛
    // و«مستندٌ» ليسَ نوعًا أصلًا. والغريبُ لا يقرأ.
    expect(await D.kind("reem", thread, "image")).toEqual({
      ok: false,
      error: "ATTACHMENT_INVALID",
    });
    expect(await D.kind("reem", thread, "document")).toEqual({
      ok: false,
      error: "MESSAGE_KIND_INVALID",
    });
    expect(await D.page("lina", thread)).toEqual({ ok: false, error: "CHAT_NOT_FOUND" });
    expect(threadIds(await D.riderThreads("reem"))).toEqual([thread]);
    expect(threadIds(await D.driverClients("fahd"))).toEqual([thread]);
  });

  it("حظرُ الراكبةِ للسائق: لا قراءةَ ولا كتابةَ ولا حذفَ ولا مقروءَ ولا حضورَ ولا مكالمة، والغرفةُ كالمعدومة", async () => {
    await blockScenario("reem", "fahd");
  });

  it("حظرُ السائقِ للراكبة: الأثرُ نفسُه في الاتّجاهِ الآخر", async () => {
    await blockScenario("fahd", "reem");
  });

  it("الحظرُ يُنهي المكالمةَ ويُلغي الإشعاراتِ المعلّقةَ داخلَ معاملتِه، ولا إشعارَ جديدٌ بعدَه", async () => {
    await reset();
    const { thread } = await startedThread("reem");
    // الإشعاراتُ السابقةُ «أُرسِلَت» — ثمَّ رسالةٌ ومكالمةٌ بإشعارين معلّقين.
    await sql`update notification_outbox set status = 'delivered', delivered_at = now()
               where (payload ->> 'direct_thread_id') = ${thread}`;
    expect(await D.post("reem", thread, "أنا عندَ البوابة")).toMatchObject({ ok: true });
    const started = await D.callStart("reem", thread);
    expect(started).toMatchObject({ ok: true, status: "started" });
    const callId = String((started.call as Json).id);
    const pendingBefore = (await outbox(thread)).filter((n) => n.status === "pending");
    expect(pendingBefore.length).toBe(2);

    // داخلَ المعاملةِ نفسِها: المكالمةُ منتهيةٌ والإشعاراتُ ملغاة؛ والتراجعُ يُعيدُ كلَّ شيء.
    let inside: { calls: Json[]; outbox: { key: string; status: string }[] } | undefined;
    await sql
      .begin(async (tx) => {
        await block("fahd", "reem", tx as unknown as Sql);
        const calls = await tx<Json[]>`
          select id::text, state, outcome from direct_calls where thread_id = ${thread}::uuid`;
        const notes = await tx<{ key: string; status: string }[]>`
          select dedup_key as key, status::text as status from notification_outbox
           where kind = 'order_chat_message' and (payload ->> 'direct_thread_id') = ${thread}
           order by created_at, dedup_key`;
        inside = { calls, outbox: notes };
        throw new Error("rollback");
      })
      .catch((e: Error) => {
        if (e.message !== "rollback") throw e;
      });
    expect(inside?.calls).toEqual([{ id: callId, state: "ended", outcome: "missed" }]);
    expect(inside?.outbox.filter((n) => n.status === "pending")).toEqual([]);
    expect(await callRows(thread)).toEqual([{ id: callId, state: "ringing", outcome: null }]);
    expect((await outbox(thread)).filter((n) => n.status === "pending").length).toBe(2);

    // مكالمةٌ مُجابةٌ ثمَّ حظرٌ فعليّ: تُنهى `completed` ولا إشعارَ «فائتة».
    expect(await D.callAnswer("fahd", thread, callId)).toMatchObject({
      ok: true,
      status: "active",
    });
    const before = await outbox(thread);
    expect(await block("fahd", "reem")).toMatchObject({ ok: true });
    expect(await callRows(thread)).toEqual([{ id: callId, state: "ended", outcome: "completed" }]);
    const after = await outbox(thread);
    expect(after.map((n) => n.key)).toEqual(before.map((n) => n.key));
    expect(after.filter((n) => n.status === "pending")).toEqual([]);

    // البوّابةُ تقرأُ ما أنهاه الحظرُ لتبثَّ `call:state ended` — للطرفينِ بمعرّفَي الغرفةِ والمكالمةِ وحدَهما.
    const ended = createDirectBlockEndedCallsReader(sql);
    expect(await ended(ids.fahd)).toEqual([{ threadId: thread, callId }]);
    expect(await ended(ids.reem)).toEqual([{ threadId: thread, callId }]);
    expect(await ended(ids.lina)).toEqual([]);
    expect(await ended("not-a-uuid")).toEqual([]);

    // لا إشعارَ جديدٌ بعدَ الحظر: لا من الدالّةِ مباشرة، ولا من انتهاءِ مكالمة.
    const [enq] = await sql<{ r: boolean }[]>`
      select enqueue_direct_chat_notice(${thread}::uuid, ${ids.fahd}::uuid, 'rider',
        (select max(seq) from direct_messages where thread_id = ${thread}::uuid)) as r`;
    expect(enq?.r).toBe(false);
    expect(await D.post("reem", thread, "بعدَ الحظر")).toEqual({
      ok: false,
      error: "CHAT_NOT_FOUND",
    });
    expect(await D.callStart("reem", thread)).toEqual({ ok: false, error: "CHAT_NOT_FOUND" });
    expect((await outbox(thread)).map((n) => n.key)).toEqual(before.map((n) => n.key));
  });

  it("رفعُ الحظر يُعيدُ الرسائلَ السابقةَ بقواعدِها، بلا مكالمةٍ ولا إشعاراتٍ ملغاة", async () => {
    await reset();
    const { thread } = await startedThread("reem");
    const started = await D.callStart("reem", thread);
    const callId = String((started.call as Json).id);
    const seqsBefore = ((await D.page("reem", thread)).messages as Json[]).map((m) => m.seq);
    expect(await block("reem", "fahd")).toMatchObject({ ok: true });
    const notesBlocked = await outbox(thread);
    expect(await unblock("reem", "fahd")).toMatchObject({ ok: true });

    const page = await D.page("reem", thread);
    expect(page.ok).toBe(true);
    const seqs = (page.messages as Json[]).map((m) => m.seq);
    // ما قبلَ الحظرِ كلُّه، وسطرُ المكالمةِ المنتهيةِ بعدَه.
    expect(seqs.slice(0, seqsBefore.length)).toEqual(seqsBefore);
    expect(await D.page("fahd", thread)).toMatchObject({ ok: true });
    expect(await D.callGet("reem", thread)).toMatchObject({ ok: true, call: null });
    expect(await callRows(thread)).toEqual([{ id: callId, state: "ended", outcome: "missed" }]);
    expect(await outbox(thread)).toEqual(notesBlocked);
    expect(threadIds(await D.riderThreads("reem"))).toEqual([thread]);
    expect(threadIds(await D.driverClients("fahd"))).toEqual([thread]);
    // القواعدُ نفسُها بعدَ الرفع: السائقُ في نافذةِ الردِّ يكتب، وبعدَها مقيّد.
    expect(await D.post("fahd", thread, "عدنا")).toMatchObject({ ok: true });
    await sql`update direct_threads set rider_last_message_at = now() - interval '31 minutes',
                                        on_the_way_until = null, rider_allows_driver_anytime = false
               where id = ${thread}::uuid`;
    expect(await D.post("fahd", thread, "متأخّر")).toEqual({
      ok: false,
      error: "CHAT_CLOSED",
      reason: "rider_restricted",
    });
  });

  it("الحسابُ المحجوبُ على المنصّةِ لا يصلُ غرفتَه ولا قائمتَه من القاعدةِ أيضًا", async () => {
    await reset();
    const { thread } = await startedThread("reem");
    await sql`update users set is_blocked = true where id = ${ids.reem}::uuid`;
    expect(await D.page("reem", thread)).toEqual({ ok: false, error: "CHAT_NOT_FOUND" });
    expect(await D.post("reem", thread, "x")).toEqual({ ok: false, error: "CHAT_NOT_FOUND" });
    expect(await D.riderThreads("reem")).toEqual({ ok: false, error: "NOT_FOUND" });
    await sql`update users set is_blocked = false where id = ${ids.reem}::uuid`;
    expect(await D.page("reem", thread)).toMatchObject({ ok: true });
  });

  it("التنزيلُ يحملُ رسائلَ صاحبِه المباشرةَ وحدَها، بلا رسائلِ الطرفِ الآخرِ ولا معرّفاتِه", async () => {
    await reset();
    const { thread } = await startedThread("reem");
    expect(await block("fahd", "reem")).toMatchObject({ ok: true });
    for (const [who, mine, theirs] of [
      ["reem", "مرحبا من reem", "أهلا reem"],
      ["fahd", "أهلا reem", "مرحبا من reem"],
    ] as const) {
      const [row] = await sql<{ r: Json }[]>`select export_my_data(${TG[who]}) as r`;
      const sections = (row?.r.sections ?? {}) as Json;
      const direct = sections.directMessages as Json | undefined;
      expect(direct).toBeDefined();
      const bodies = ((direct?.messages as Json[] | undefined) ?? []).map((m) => m.body);
      expect(bodies).toContain(mine);
      expect(bodies).not.toContain(theirs);
      const text = JSON.stringify(direct);
      const other = who === "reem" ? ids.fahd : ids.reem;
      expect(text).not.toContain(other);
      expect(text).not.toContain(thread);
      expect(text).not.toContain(driverId);
    }
  });

  it("التزامن: الحظرُ قبلَ الإرسالِ وبدءِ المكالمةِ والحضور يغلبُها، والإرسالُ قبلَه يُلغى إشعارُه", async () => {
    await reset();
    const { thread } = await startedThread("reem");
    await sql`update notification_outbox set status = 'delivered', delivered_at = now()
               where (payload ->> 'direct_thread_id') = ${thread}`;
    const countBefore = await messageCount(thread);

    // (أ) الحظرُ في معاملةٍ مفتوحة ⇒ الإرسالُ والمكالمةُ والحضورُ ينتظرونَ ثمَّ يُرفَضونَ كالمعدوم.
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let blockedIn: () => void = () => {};
    const inTx = new Promise<void>((r) => {
      blockedIn = r;
    });
    const blocking = sql.begin(async (tx) => {
      await block("fahd", "reem", tx as unknown as Sql);
      blockedIn();
      await gate;
    });
    await inTx;
    const racers = [
      D.post("reem", thread, "سباق", ghost(), sql2),
      D.callStart("reem", thread, sql2),
      D.presence("reem", thread, true, sql2),
    ];
    const settled = await Promise.race([
      Promise.all(racers).then(() => "done"),
      new Promise((r) => setTimeout(() => r("waiting"), 400)),
    ]);
    expect(settled).toBe("waiting");
    release();
    await blocking;
    const results = await Promise.all(racers);
    for (const r of results) expect(r).toEqual({ ok: false, error: "CHAT_NOT_FOUND" });
    expect(await messageCount(thread)).toBe(countBefore);
    expect(await callRows(thread)).toEqual([]);
    expect(await presenceOf(thread)).toEqual({ rider: null, driver: null });

    // (ب) إرسالٌ في معاملةٍ مفتوحة ثمَّ حظر: الحظرُ ينتظرُه، ثمَّ يُلغي إشعارَه.
    expect(await unblock("fahd", "reem")).toMatchObject({ ok: true });
    let releaseB: () => void = () => {};
    const gateB = new Promise<void>((r) => {
      releaseB = r;
    });
    let postedIn: () => void = () => {};
    const postedTx = new Promise<void>((r) => {
      postedIn = r;
    });
    const posting = sql2.begin(async (tx) => {
      const r = await D.post("reem", thread, "قبلَ الحظرِ بلحظة", ghost(), tx as unknown as Sql);
      postedIn();
      await gateB;
      return r;
    });
    await postedTx;
    const blockingB = block("fahd", "reem");
    const waitedB = await Promise.race([
      blockingB.then(() => "done"),
      new Promise((r) => setTimeout(() => r("waiting"), 400)),
    ]);
    expect(waitedB).toBe("waiting");
    releaseB();
    expect(await posting).toMatchObject({ ok: true, status: "added" });
    expect(await blockingB).toMatchObject({ ok: true });
    const notes = await outbox(thread);
    expect(notes.filter((n) => n.status === "pending")).toEqual([]);
    expect(notes.some((n) => n.status === "canceled")).toBe(true);
  });
});
