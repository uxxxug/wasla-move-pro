/**
 * الغرض: «اطلب من دائرتي أولًا» على قاعدةٍ حقيقيّة (`WR-65` · ADR 0327) — ما لا تقيسُه الوحدة:
 *   ــ العدُّ الحيُّ صادق: سائقُ دائرةٍ نشطٌ متاحٌ موثَّقٌ يقدّمُ الخدمةَ يُعَدّ، وغيرُ المتاحِ وغيرُ
 *      العضوِ والمدعوُّ غيرُ المقبولِ والمحظورُ (في أيِّ اتّجاه) لا يُعَدّ — وبلا كشفِ مَن حظر.
 *   ــ الجولة 0 ذرّيّة: عروضٌ بالجولة 0 وصفُّ إشعارٍ لكلٍّ منها، ولا يتغيّرُ `broadcast_round`
 *      (لا تُخصَمُ من حدِّ الجولات)، والنداءُ الثاني لا يكتبُ شيئًا.
 *   ــ لا جولةَ عامّةَ قبلَ نهايةِ النافذة: القارئُ لا يرشّحُ الطلب، و`open_offer_round` يرفضُ الجولة 1؛
 *      وبعدَها تُفتَحُ الجولة 1 من `broadcast_round = 0` كأنَّ الجولة 0 لم تكن.
 *   ــ راكبٌ بلا دوائرَ أو بلا سائقٍ متاح: لا كتابةَ ولا نافذة (`circle_priority_until` يبقى `null`).
 *   ــ عرضُ الجولة 0 عرضٌ حقيقيٌّ يعرفُه `claim_ride` (لا `OFFER_NOT_VALID`).
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readCircleFirstAvailability } from "../../packages/application/network/circle-first.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createSearchingOrderFinder } from "../../packages/infrastructure/dispatch/dispatch-adapters.ts";
import { createCircleFirstStore } from "../../packages/infrastructure/network/circle-first-adapters.ts";
import type { CityId } from "../../packages/shared/kernel/index.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";
import { seedCapableDriver } from "../support/seed-capable-driver.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
const describeIf = DATABASE_URL === "" ? describe.skip : describe;

const TG = {
  rider: 991_650_001,
  lonely: 991_650_002,
  member: 991_650_011,
  offline: 991_650_012,
  stranger: 991_650_013,
  blocked: 991_650_014,
  blocker: 991_650_015,
  invited: 991_650_016,
} as const;
const PICKUP = "SRID=4326;POINT(39.1728 21.5433)";

let sql: Sql;
let cityId: CityId;
let city: ActiveCityHandle | undefined;
let riderUser = "";
let riderRow = "";
let lonelyUser = "";
let lonelyRow = "";
let circleId = "";
const drivers = {} as Record<
  "member" | "offline" | "stranger" | "blocked" | "blocker" | "invited",
  { id: string; user: string }
>;
const created: string[] = [];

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

async function driver(telegramId: number, available: boolean) {
  const id = await seedCapableDriver({ sql, cityId, service: "transport", telegramId });
  await sql`
    insert into driver_availability (city_id, driver_id, is_available, changed_at)
    values (${cityId}::uuid, ${id}::uuid, ${available}, now())
    on conflict (driver_id) do update set is_available = excluded.is_available, changed_at = now()`;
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

async function orderRow(id: string) {
  const [row] = await sql<{ broadcast_round: number; until: Date | null }[]>`
    select broadcast_round, circle_priority_until as until from orders where id = ${id}::uuid`;
  if (row === undefined) throw new Error("order row");
  return row;
}

async function openRound(id: string, round: number, driverId: string) {
  const entries = JSON.stringify([{ driver_id: driverId, score: 1, distance_km: 1 }]);
  const [row] = await sql<{ r: { ok: boolean; error?: string } }[]>`
    select open_offer_round(${id}::uuid, ${round}, now() + interval '45 seconds',
                            ${entries}::text::jsonb) as r`;
  return row?.r;
}

beforeAll(async () => {
  if (DATABASE_URL === "") return;
  sql = createSql({ connectionString: DATABASE_URL });
  city = await ensureActiveCity(sql);
  cityId = city.cityId as CityId;
  ({ user: riderUser, row: riderRow } = await rider(TG.rider));
  ({ user: lonelyUser, row: lonelyRow } = await rider(TG.lonely));
  drivers.member = await driver(TG.member, true);
  drivers.offline = await driver(TG.offline, false);
  drivers.stranger = await driver(TG.stranger, true);
  drivers.blocked = await driver(TG.blocked, true);
  drivers.blocker = await driver(TG.blocker, true);
  drivers.invited = await driver(TG.invited, true);

  const [c] = await sql<{ id: string }[]>`
    insert into circles (owner_user_id, city_id, name)
    values (${riderUser}::uuid, ${cityId}::uuid, 'العائلة') returning id`;
  if (c === undefined) throw new Error("circles");
  circleId = c.id;
  for (const who of ["member", "offline", "blocked", "blocker"] as const) {
    await sql`
      insert into circle_members (circle_id, member_user_id, city_id, status, joined_at)
      values (${circleId}::uuid, ${drivers[who].user}::uuid, ${cityId}::uuid, 'active', now())`;
  }
  await sql`
    insert into circle_members (circle_id, member_user_id, city_id, status, expires_at)
    values (${circleId}::uuid, ${drivers.invited.user}::uuid, ${cityId}::uuid, 'invited',
            now() + interval '7 days')`;
  // حظرٌ في الاتّجاهين: الراكبُ حظرَ أحدَهما، والآخرُ حظرَ الراكب.
  await sql`
    insert into network_relationships (owner_user_id, counterpart_user_id, city_id, state)
    values (${riderUser}::uuid, ${drivers.blocked.user}::uuid, ${cityId}::uuid, 'blocked'),
           (${drivers.blocker.user}::uuid, ${riderUser}::uuid, ${cityId}::uuid, 'blocked')`;
});

afterAll(async () => {
  if (DATABASE_URL === "" || process.env.WR65_KEEP === "1") return;
  if (created.length > 0) {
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
  await sql`delete from riders where id in (${riderRow}::uuid, ${lonelyRow}::uuid)`;
  await sql`delete from users where telegram_id = any(${Object.values(TG)}::bigint[])`;
  await restoreCityBaseline(sql, city);
  await sql.end();
});

describeIf("WR-65 — اطلب من دائرتي أولًا", () => {
  it("العدُّ الحيُّ صادق: العضوُ النشطُ المتاحُ وحدَه، والحظرُ في الاتّجاهينِ يُسقِطُ صامتًا", async () => {
    const store = createCircleFirstStore(sql);
    const mine = await readCircleFirstAvailability(store, riderUser, "transport");
    expect(mine).toEqual({ ok: true, value: { circles: 1, available: 1, windowSeconds: 20 } });
    const delivery = await readCircleFirstAvailability(store, riderUser, "delivery");
    expect(delivery.ok && delivery.value.available).toBe(0);
    const lonely = await readCircleFirstAvailability(store, lonelyUser, "transport");
    expect(lonely).toEqual({ ok: true, value: { circles: 0, available: 0, windowSeconds: 20 } });
  });

  it("الجولة 0 ذرّيّة ولا تُخصَمُ من حدِّ الجولات، ولا جولةَ عامّةَ قبلَ نهايةِ النافذة", async () => {
    const store = createCircleFirstStore(sql);
    const id = await order(riderRow);
    const opened = await store.openPriorityRound(id);
    expect(opened).toEqual({ ok: true, value: { opened: true, offers: 1 } });

    const offers = await sql<{ driver_id: string; round: number; ttl: number }[]>`
      select driver_id, round, extract(epoch from (expires_at - now()))::int as ttl
        from order_offers where order_id = ${id}::uuid`;
    expect(offers.map((o) => [o.driver_id, o.round])).toEqual([[drivers.member.id, 0]]);
    expect(offers[0]?.ttl).toBeGreaterThan(15);
    expect(offers[0]?.ttl).toBeLessThanOrEqual(20);
    const [outbox] = await sql<{ n: number }[]>`
      select count(*)::int as n from notification_outbox where order_id = ${id}::uuid`;
    expect(outbox?.n).toBe(1);
    const row = await orderRow(id);
    expect(row.broadcast_round).toBe(0);
    expect(row.until).not.toBeNull();

    // النداءُ الثاني لا يكتبُ شيئًا.
    expect(await store.openPriorityRound(id)).toEqual({
      ok: true,
      value: { opened: false, offers: 0 },
    });

    // القارئُ لا يرشّحُ الطلبَ، والجولة 1 مرفوضةٌ ذرّيًّا قبلَ النهاية.
    const found = await createSearchingOrderFinder(sql).findSearching(cityId, 500);
    expect(found.ok && found.value.some((o) => o.orderId === id)).toBe(false);
    expect((await openRound(id, 1, drivers.stranger.id))?.error).toBe("ROUND_ALREADY_OPENED");

    // بعدَ النافذة: الجولة 1 من `broadcast_round = 0` كأنَّ الجولة 0 لم تكن.
    await sql`update orders set circle_priority_until = now() - interval '1 second'
               where id = ${id}::uuid`;
    const again = await createSearchingOrderFinder(sql).findSearching(cityId, 500);
    expect(again.ok && again.value.some((o) => o.orderId === id)).toBe(true);
    expect((await openRound(id, 1, drivers.stranger.id))?.ok).toBe(true);
    expect((await orderRow(id)).broadcast_round).toBe(1);
  });

  it("راكبٌ بلا دوائر، أو طلبٌ فُتحت له جولةٌ عامّة: لا كتابةَ ولا نافذة", async () => {
    const store = createCircleFirstStore(sql);
    const lonely = await order(lonelyRow);
    expect(await store.openPriorityRound(lonely)).toEqual({
      ok: true,
      value: { opened: false, offers: 0 },
    });
    expect((await orderRow(lonely)).until).toBeNull();
    const [n] = await sql<{ n: number }[]>`
      select count(*)::int as n from order_offers where order_id = ${lonely}::uuid`;
    expect(n?.n).toBe(0);

    const late = await order(riderRow);
    expect((await openRound(late, 1, drivers.stranger.id))?.ok).toBe(true);
    expect((await store.openPriorityRound(late)).ok).toBe(true);
    expect((await orderRow(late)).until).toBeNull();
  });

  it("عرضُ الجولة 0 عرضٌ حقيقيٌّ يعرفُه claim_ride", async () => {
    const store = createCircleFirstStore(sql);
    const id = await order(riderRow);
    expect((await store.openPriorityRound(id)).ok).toBe(true);
    const [row] = await sql<{ r: { ok: boolean; error?: string } }[]>`
      select claim_ride(${id}::uuid, ${drivers.member.id}::uuid) as r`;
    expect(row?.r.error).not.toBe("OFFER_NOT_VALID");
    const [stranger] = await sql<{ r: { ok: boolean; error?: string } }[]>`
      select claim_ride(${id}::uuid, ${drivers.stranger.id}::uuid) as r`;
    expect(stranger?.r.ok).toBe(false);
  });
});
