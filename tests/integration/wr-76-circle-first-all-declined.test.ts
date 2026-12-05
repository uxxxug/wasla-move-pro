/**
 * الغرض: الانتقالُ المبكّرُ من أولويّةِ الدائرةِ عندَ الرفضِ الصريحِ من الجميع (`WR-76` · ADR 0338 يعدّلُ ADR 0327)
 *   على قاعدةٍ حقيقيّة، عبرَ منفذِ الرفضِ الواحدِ نفسِه الذي يتقاسمُه البوتُ والتطبيقُ المصغَّر:
 *   ــ رفضَ الجميعُ صراحةً ⇒ `circle_priority_until` يصيرُ الآن، ويُنادى المُطلِقُ مرّةً واحدة، ويرشّحُ القارئُ
 *      الطلب، وتُفتَحُ الجولة 1 فورًا.
 *   ــ رفضَ بعضُهم وصمتَ آخر ⇒ النافذةُ قائمةٌ كما هي، ولا جولةَ عامّةَ، ولا نداء (الصمتُ ليسَ رفضًا).
 *   ــ رفضَ أحدُهم وقَبِلَ الآخر ⇒ مسارُ `claim_ride` كما هو، ولا تحرير.
 *   ــ آخرُ رفضينِ متزامنين ⇒ تحريرٌ واحدٌ لا أكثر.
 *   ــ رفضُ عرضِ جولةٍ ≥ 1، وطلبٌ بلا الخيار ⇒ لا يتغيّرُ شيءٌ ولا نداء.
 *   ــ العرضُ المنتهي (الصمتُ حتّى نهايةِ المهلة) لا يُحسَبُ رفضًا.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createOfferDecisionPort,
  createSearchingOrderFinder,
} from "../../packages/infrastructure/dispatch/dispatch-adapters.ts";
import { createCircleFirstStore } from "../../packages/infrastructure/network/circle-first-adapters.ts";
import type { CityId, DriverId, OfferId } from "../../packages/shared/kernel/index.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";
import { seedCapableDriver } from "../support/seed-capable-driver.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
const describeIf = DATABASE_URL === "" ? describe.skip : describe;

const TG = {
  rider: 991_760_001,
  plain: 991_760_002,
  first: 991_760_011,
  second: 991_760_012,
  blocked: 991_760_013,
  stranger: 991_760_014,
} as const;
const PICKUP = "SRID=4326;POINT(39.1728 21.5433)";

let sql: Sql;
let cityId: CityId;
let city: ActiveCityHandle | undefined;
let riderUser = "";
let riderRow = "";
let plainRow = "";
let circleId = "";
const drivers = {} as Record<
  "first" | "second" | "blocked" | "stranger",
  { id: string; user: string }
>;
const created: string[] = [];
const released: string[] = [];

async function rider(telegramId: number): Promise<{ user: string; row: string }> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (city_id, role, telegram_id, full_name, language_code)
    values (${cityId}::uuid, 'rider', ${telegramId}, 'راكب الدائرة', 'ar')
    on conflict (telegram_id) do update set city_id = excluded.city_id returning id`;
  if (u === undefined) throw new Error("users");
  const [r] = await sql<{ id: string }[]>`
    insert into riders (city_id, user_id) values (${cityId}::uuid, ${u.id}::uuid)
    on conflict (user_id) do update set user_id = excluded.user_id returning id`;
  if (r === undefined) throw new Error("riders");
  return { user: u.id, row: r.id };
}

async function driver(telegramId: number) {
  const id = await seedCapableDriver({ sql, cityId, service: "transport", telegramId });
  await sql`
    insert into driver_availability (city_id, driver_id, is_available, changed_at)
    values (${cityId}::uuid, ${id}::uuid, true, now())
    on conflict (driver_id) do update set is_available = true, changed_at = now()`;
  const [u] = await sql<{ user_id: string }[]>`select user_id from drivers where id = ${id}::uuid`;
  if (u === undefined) throw new Error("drivers");
  return { id, user: u.user_id };
}

async function order(riderId: string): Promise<string> {
  const [o] = await sql<{ id: string }[]>`
    insert into orders (city_id, rider_id, service, status, pickup, broadcast_round, searching_since)
    values (${cityId}::uuid, ${riderId}::uuid, 'transport', 'searching', ${PICKUP}::geography, 0, now())
    returning id`;
  if (o === undefined) throw new Error("orders");
  created.push(o.id);
  return o.id;
}

/** طلبٌ بالخيارِ فُتحت له الجولة 0، وعروضُه بحسبِ السائق. */
async function circleOrder(): Promise<{ id: string; offer: Record<string, OfferId> }> {
  const id = await order(riderRow);
  const opened = await createCircleFirstStore(sql).openPriorityRound(id);
  expect(opened).toEqual({ ok: true, value: { opened: true, offers: 2 } });
  const rows = await sql<{ id: string; driver_id: string }[]>`
    select id, driver_id from order_offers where order_id = ${id}::uuid and round = 0`;
  const offer: Record<string, OfferId> = {};
  for (const r of rows) offer[r.driver_id] = r.id as OfferId;
  return { id, offer };
}

async function until(id: string): Promise<Date | null> {
  const [row] = await sql<{ until: Date | null }[]>`
    select circle_priority_until as until from orders where id = ${id}::uuid`;
  if (row === undefined) throw new Error("order row");
  return row.until;
}

async function inWindow(id: string): Promise<boolean> {
  const [row] = await sql<{ open: boolean }[]>`
    select coalesce(circle_priority_until > now(), false) as open from orders where id = ${id}::uuid`;
  return row?.open === true;
}

async function openRound(id: string, round: number, driverId: string) {
  const entries = JSON.stringify([{ driver_id: driverId, score: 1, distance_km: 1 }]);
  const [row] = await sql<{ r: { ok: boolean; error?: string } }[]>`
    select open_offer_round(${id}::uuid, ${round}, now() + interval '45 seconds',
                            ${entries}::text::jsonb) as r`;
  return row?.r;
}

/** `WR-78`: نافذةُ قرارِ الراكب (`WR-09`) للمدينة — الإنتاجُ يعملُ بـ30 في المدنِ الخمس، والافتراضيُّ 0. */
let choiceBaseline: unknown = null;
async function setRiderChoice(seconds: number): Promise<void> {
  await sql`insert into platform_settings (city_id, key, value, value_type, description_ar)
             values (${cityId}::uuid, 'rider_choice_window_seconds', to_jsonb(${seconds}::int), 'number',
                     'WR-78 test')
             on conflict (city_id, key) do update set value = excluded.value, updated_at = now()`;
}

function port() {
  return createOfferDecisionPort(sql, { onCirclePriorityReleased: (o) => released.push(o) });
}

const reject = (offerId: OfferId | undefined, driverId: string) => {
  if (offerId === undefined) throw new Error("offer");
  return port().reject(offerId, driverId as DriverId);
};

beforeAll(async () => {
  if (DATABASE_URL === "") return;
  sql = createSql({ connectionString: DATABASE_URL });
  city = await ensureActiveCity(sql);
  cityId = city.cityId as CityId;
  // `WR-78`: الاختبارُ لا يرثُ إعدادَ القاعدة. على نسخةٍ من الإنتاجِ (30 ثانية) كانَ «قَبِلَ الآخر» يسقطُ لأنَّ
  // `claim_ride` يرشّحُ ولا يُسنِد. الحالاتُ تحتَ الإعدادَين صريحةٌ أدناه، والقيمةُ الأصليّةُ تُعادُ في afterAll.
  const [choice] = await sql<{ value: unknown }[]>`
    select value from platform_settings
     where city_id = ${cityId}::uuid and key = 'rider_choice_window_seconds'`;
  choiceBaseline = choice?.value ?? null;
  await setRiderChoice(0);
  ({ user: riderUser, row: riderRow } = await rider(TG.rider));
  ({ row: plainRow } = await rider(TG.plain));
  drivers.first = await driver(TG.first);
  drivers.second = await driver(TG.second);
  drivers.blocked = await driver(TG.blocked);
  drivers.stranger = await driver(TG.stranger);

  const [c] = await sql<{ id: string }[]>`
    insert into circles (owner_user_id, city_id, name)
    values (${riderUser}::uuid, ${cityId}::uuid, 'العائلة') returning id`;
  if (c === undefined) throw new Error("circles");
  circleId = c.id;
  for (const who of ["first", "second", "blocked"] as const) {
    await sql`
      insert into circle_members (circle_id, member_user_id, city_id, status, joined_at)
      values (${circleId}::uuid, ${drivers[who].user}::uuid, ${cityId}::uuid, 'active', now())`;
  }
  // المحظورُ عضوٌ في الدائرةِ لكنّه غيرُ مؤهَّل: لا عرضَ له، فلا ينتظرُ أحدٌ ردَّه.
  await sql`
    insert into network_relationships (owner_user_id, counterpart_user_id, city_id, state)
    values (${riderUser}::uuid, ${drivers.blocked.user}::uuid, ${cityId}::uuid, 'blocked')`;
});

afterAll(async () => {
  if (DATABASE_URL === "") return;
  if (created.length > 0) {
    // المرشَّحُ (WR-09) يشيرُ إلى عرضِه؛ يُفَكُّ قبلَ حذفِ العروض.
    await sql`update orders set candidate_driver_id = null, candidate_offer_id = null,
                                candidate_expires_at = null
               where id = any(${created}::uuid[])`;
    await sql`delete from notification_outbox where order_id = any(${created}::uuid[])`;
    await sql`delete from order_offers where order_id = any(${created}::uuid[])`;
    await sql`delete from orders where id = any(${created}::uuid[])`;
  }
  await sql`delete from network_relationships where city_id = ${cityId}::uuid
              and (owner_user_id = ${riderUser}::uuid or counterpart_user_id = ${riderUser}::uuid)`;
  await sql`delete from circle_members where circle_id = ${circleId}::uuid`;
  await sql`delete from circles where id = ${circleId}::uuid`;
  for (const d of Object.values(drivers)) {
    await sql`delete from driver_availability where driver_id = ${d.id}::uuid`;
    await sql`delete from driver_capabilities where driver_id = ${d.id}::uuid`;
    await sql`delete from subscriptions where driver_id = ${d.id}::uuid`;
    await sql`delete from drivers where id = ${d.id}::uuid`;
  }
  const everyone = await sql<{ id: string }[]>`
    select id from users where telegram_id = any(${Object.values(TG)}::bigint[])`;
  await sql`delete from audit_log where actor_user_id = any(${everyone.map((u) => u.id)}::uuid[])`;
  await sql`delete from riders where id in (${riderRow}::uuid, ${plainRow}::uuid)`;
  await sql`delete from users where telegram_id = any(${Object.values(TG)}::bigint[])`;
  if (choiceBaseline === null) {
    await sql`delete from platform_settings
               where city_id = ${cityId}::uuid and key = 'rider_choice_window_seconds'`;
  } else {
    await sql`update platform_settings set value = ${sql.json(choiceBaseline as never)}, updated_at = now()
               where city_id = ${cityId}::uuid and key = 'rider_choice_window_seconds'`;
  }
  await restoreCityBaseline(sql, city);
  await sql.end();
});

describeIf("WR-76 — الانتقالُ المبكّرُ عندَ رفضِ جميعِ سائقي الدائرة", () => {
  it("رفضَ الجميعُ صراحةً: تنتهي الأولويّةُ فورَ آخرِ رفضٍ ويُطلَقُ السوقُ العامُّ مرّةً واحدة", async () => {
    const { id, offer } = await circleOrder();
    released.length = 0;

    expect(await reject(offer[drivers.first.id], drivers.first.id)).toEqual({
      ok: true,
      value: true,
    });
    // بعدَ الرفضِ الأوّلِ والثاني لم يردَّ: النافذةُ قائمة.
    expect(await inWindow(id)).toBe(true);
    expect(released).toEqual([]);

    expect(await reject(offer[drivers.second.id], drivers.second.id)).toEqual({
      ok: true,
      value: true,
    });
    expect(await inWindow(id)).toBe(false);
    expect(released).toEqual([id]);

    const found = await createSearchingOrderFinder(sql).findSearching(cityId, 500);
    expect(found.ok && found.value.some((o) => o.orderId === id)).toBe(true);
    expect((await openRound(id, 1, drivers.stranger.id))?.ok).toBe(true);
  });

  it("صمتَ سائقٌ واحد: النافذةُ قائمةٌ حتّى نهايتِها ولا جولةَ عامّةَ ولا نداء", async () => {
    const { id, offer } = await circleOrder();
    const before = await until(id);
    released.length = 0;

    expect((await reject(offer[drivers.first.id], drivers.first.id)).ok).toBe(true);
    expect(await until(id)).toEqual(before);
    expect(released).toEqual([]);
    expect((await openRound(id, 1, drivers.stranger.id))?.error).toBe("ROUND_ALREADY_OPENED");
  });

  it("العرضُ المنتهي بالصمتِ لا يُحسَبُ رفضًا صريحًا", async () => {
    const { id, offer } = await circleOrder();
    const before = await until(id);
    released.length = 0;
    await sql`update order_offers set status = 'expired', updated_at = now()
               where id = ${offer[drivers.second.id] ?? ""}::uuid`;

    expect((await reject(offer[drivers.first.id], drivers.first.id)).ok).toBe(true);
    expect(await until(id)).toEqual(before);
    expect(released).toEqual([]);
  });

  it("رفضَ أحدُهم وقَبِلَ الآخر: مسارُ claim_ride كما هو، ولا تحرير", async () => {
    const { id, offer } = await circleOrder();
    released.length = 0;
    const [claim] = await sql<{ r: { ok: boolean } }[]>`
      select claim_ride(${id}::uuid, ${drivers.second.id}::uuid) as r`;
    expect(claim?.r.ok).toBe(true);

    const result = await reject(offer[drivers.first.id], drivers.first.id);
    expect(result.ok).toBe(true);
    expect(released).toEqual([]);
    const [row] = await sql<{ status: string; assigned: string | null }[]>`
      select status::text as status, assigned_driver_id::text as assigned
        from orders where id = ${id}::uuid`;
    expect(row?.assigned).toBe(drivers.second.id);
    expect(row?.status).not.toBe("searching");
  });

  it("آخرُ رفضينِ متزامنين: تحريرٌ واحدٌ لا أكثر", async () => {
    const { id, offer } = await circleOrder();
    released.length = 0;
    const results = await Promise.all([
      reject(offer[drivers.first.id], drivers.first.id),
      reject(offer[drivers.second.id], drivers.second.id),
    ]);
    expect(results.every((r) => r.ok && r.value === true)).toBe(true);
    expect(await inWindow(id)).toBe(false);
    expect(released).toEqual([id]);
  });

  it("رفضُ عرضِ جولةٍ ≥ 1 وطلبٌ بلا الخيار: لا يتغيّرُ شيءٌ ولا نداء", async () => {
    const id = await order(plainRow);
    expect((await openRound(id, 1, drivers.stranger.id))?.ok).toBe(true);
    const [o] = await sql<{ id: string }[]>`
      select id from order_offers where order_id = ${id}::uuid and round = 1`;
    released.length = 0;
    expect(await reject(o?.id as OfferId, drivers.stranger.id)).toEqual({ ok: true, value: true });
    expect(await until(id)).toBeNull();
    expect(released).toEqual([]);
    const [status] = await sql<{ status: string }[]>`
      select status from order_offers where id = ${o?.id ?? ""}::uuid`;
    expect(status?.status).toBe("rejected");
  });

  it("الرفضُ المكرَّرُ أو لعرضِ غيرِه لا يحرِّرُ ولا يُحسَب", async () => {
    const { id, offer } = await circleOrder();
    released.length = 0;
    // السائقُ الثاني يحاولُ رفضَ عرضِ الأوّل: لا أثر.
    expect(await reject(offer[drivers.first.id], drivers.second.id)).toEqual({
      ok: true,
      value: false,
    });
    expect((await reject(offer[drivers.first.id], drivers.first.id)).ok).toBe(true);
    expect(await reject(offer[drivers.first.id], drivers.first.id)).toEqual({
      ok: true,
      value: false,
    });
    expect(await inWindow(id)).toBe(true);
    expect(released).toEqual([]);
  });
});

describeIf("WR-78 — الانتقالُ المبكّرُ تحتَ نافذةِ قرارِ الراكب (WR-09، إعدادُ الإنتاج 30 ثانية)", () => {
  // حالةُ «قَبِلَ الآخر» أعلاه أسندت طلبًا لسائقِ الدائرة؛ يُغلَقُ فلا يسقطُ القبولُ هنا بـDRIVER_HAS_ACTIVE_ORDER.
  beforeEach(async () => {
    await sql`update orders set status = 'cancelled', cancelled_reason = 'wr-78 test reset',
                                candidate_driver_id = null, candidate_offer_id = null, candidate_expires_at = null
               where id = any(${created}::uuid[]) and status <> 'cancelled'`;
  });

  async function held(id: string) {
    const [row] = await sql<
      { status: string; assigned: string | null; candidate: string | null; alive: boolean }[]
    >`select status::text as status, assigned_driver_id::text as assigned,
             candidate_driver_id::text as candidate,
             coalesce(candidate_expires_at > now(), false) as alive
        from orders where id = ${id}::uuid`;
    if (row === undefined) throw new Error("order row");
    return row;
  }

  it("قَبِلَ سائقٌ فصارَ مرشَّحًا ورفضَ الآخر: لا تحرير، والطلبُ محجوزٌ للمرشَّحِ حتّى قرارِ الراكب", async () => {
    await setRiderChoice(30);
    try {
      const { id, offer } = await circleOrder();
      released.length = 0;
      const [claim] = await sql<{ r: { ok: boolean; pending_rider?: boolean } }[]>`
        select claim_ride(${id}::uuid, ${drivers.second.id}::uuid) as r`;
      expect(claim?.r.ok).toBe(true);
      expect(claim?.r.pending_rider).toBe(true);

      expect(await reject(offer[drivers.first.id], drivers.first.id)).toEqual({
        ok: true,
        value: true,
      });
      expect(released).toEqual([]);
      expect(await inWindow(id)).toBe(true);
      expect(await held(id)).toEqual({
        status: "searching",
        assigned: null,
        candidate: drivers.second.id,
        alive: true,
      });
    } finally {
      await setRiderChoice(0);
    }
  });

  it("المرشَّحُ الحيُّ لا يرفضُ عرضَه، ولا تُحرَّرُ الأولويّةُ ولو رفضَ الباقون (كانَ يُحرِّر)", async () => {
    await setRiderChoice(30);
    try {
      const { id, offer } = await circleOrder();
      released.length = 0;
      await sql`select claim_ride(${id}::uuid, ${drivers.second.id}::uuid)`;
      expect(await reject(offer[drivers.first.id], drivers.first.id)).toEqual({
        ok: true,
        value: true,
      });

      // قبلَ WR-78: { ok: true, value: true } ثمَّ تحريرٌ وجولةٌ عامّةٌ تتلقّى ORDER_HELD.
      expect(await reject(offer[drivers.second.id], drivers.second.id)).toEqual({
        ok: true,
        value: false,
      });
      expect(released).toEqual([]);
      expect(await inWindow(id)).toBe(true);
      const [o] = await sql<{ status: string }[]>`
        select status::text as status from order_offers where id = ${offer[drivers.second.id] ?? ""}::uuid`;
      expect(o?.status).toBe("pending");
      expect((await held(id)).candidate).toBe(drivers.second.id);
    } finally {
      await setRiderChoice(0);
    }
  });

  it("الدالّةُ نفسُها لا تُحرِّرُ وللطلبِ مرشَّحٌ حيّ (دفاعٌ في العمق، ولو رُفِضَت العروضُ كلُّها بطريقٍ آخر)", async () => {
    await setRiderChoice(30);
    try {
      const { id } = await circleOrder();
      await sql`select claim_ride(${id}::uuid, ${drivers.second.id}::uuid)`;
      await sql`update order_offers set status = 'rejected', responded_at = now(), updated_at = now()
                 where order_id = ${id}::uuid and round = 0`;
      const [r] = await sql<{ r: { released: boolean } }[]>`
        select release_circle_priority_if_all_declined(${id}::uuid) as r`;
      expect(r?.r.released).toBe(false);
      expect(await inWindow(id)).toBe(true);

      // بعدَ انتهاءِ موعدِ المرشَّحِ يعودُ الحكمُ إلى قاعدةِ WR-76 كما هي.
      await sql`update orders set candidate_expires_at = now() - interval '1 second' where id = ${id}::uuid`;
      const [r2] = await sql<{ r: { released: boolean } }[]>`
        select release_circle_priority_if_all_declined(${id}::uuid) as r`;
      expect(r2?.r.released).toBe(true);
    } finally {
      await setRiderChoice(0);
    }
  });
});
