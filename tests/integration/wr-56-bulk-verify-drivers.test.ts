/**
 * الغرض: WR-56 (ADR 0318) — `admin_verify_pending_drivers` على قاعدةٍ حقيقيّة: توثّقُ المنتظرين
 *   غيرَ المحظورين وحدَهم (المرفوضُ والمعلَّقُ والمحظورُ لا يُمسّون)، وتبدأُ الشهرَ المجانيَّ لكلٍّ،
 *   وتكتبُ سطرَ تدقيقٍ لكلِّ سائقٍ وسطراً جامعاً، وتحصرُ الدفعةَ في المدينةِ إن طُلِبت، وغيرُ
 *   المسؤولِ مردود، وحارسُ الوثائقِ يبقى حاكماً.
 * الحالة: اختبار تكامل فعلي — يتطلب TEST_DATABASE_URL.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";
import {
  pinRequiredDocumentTypes,
  type RequiredDocumentTypesSnapshot,
  restoreRequiredDocumentTypes,
} from "../support/required-documents-policy.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

type Payload = Record<string, unknown>;

let sql: Sql;
let cityId = "";
let otherCityId = "";
let cityHandle: ActiveCityHandle | undefined;
let policy: RequiredDocumentTypesSnapshot | undefined;
let adminId = "";
let riderId = "";
const ids: Record<string, string> = {};
let tg = 956_100_000;

async function truncate(): Promise<void> {
  await sql`truncate table subscription_notices, notification_outbox, audit_log, subscriptions,
                           driver_documents, driver_capabilities, driver_availability, drivers, users
                     restart identity cascade`;
}

async function driver(
  key: string,
  status: string,
  options: { blocked?: boolean; city?: string } = {},
): Promise<void> {
  tg += 1;
  const city = options.city ?? cityId;
  const [user] = await sql<{ id: string }[]>`
    insert into users (city_id, telegram_id, full_name, role, is_blocked)
    values (${city}::uuid, ${tg}, ${`سائق ${key}`}, 'driver', ${options.blocked ?? false})
    returning id
  `;
  const [row] = await sql<{ id: string }[]>`
    insert into drivers (city_id, user_id, verification_status, vehicle_type, plate_number)
    values (${city}::uuid, ${user?.id ?? ""}::uuid, ${status}::verification_status, 'sedan',
            ${`W56-${key}`})
    returning id
  `;
  ids[key] = row?.id ?? "";
}

async function statusOf(key: string): Promise<string> {
  const [row] = await sql<{ s: string }[]>`
    select verification_status::text as s from drivers where id = ${ids[key] ?? ""}::uuid
  `;
  return row?.s ?? "";
}

describeIf("WR-56 — توثيقُ المنتظرين دفعةً واحدة", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL ?? "" });
    await truncate();
    cityHandle = await ensureActiveCity(sql, {
      groups: { support: -1001, escalation: -1002, unsubscribed: -1003 },
    });
    cityId = cityHandle.cityId;
    policy = await pinRequiredDocumentTypes(sql, cityId, []);
    const [other] = await sql<{ id: string }[]>`
      select id from cities where id <> ${cityId}::uuid order by code limit 1
    `;
    otherCityId = other?.id ?? cityId;

    const [admin] = await sql<{ id: string }[]>`
      insert into users (city_id, telegram_id, full_name, role)
      values (${cityId}::uuid, 956100000, 'مسؤول WR-56', 'admin') returning id
    `;
    adminId = admin?.id ?? "";
    const [rider] = await sql<{ id: string }[]>`
      insert into users (city_id, telegram_id, full_name, role)
      values (${cityId}::uuid, 956199999, 'راكب WR-56', 'rider') returning id
    `;
    riderId = rider?.id ?? "";

    await driver("p1", "pending");
    await driver("p2", "pending");
    await driver("rej", "rejected");
    await driver("sus", "suspended");
    await driver("blk", "pending", { blocked: true });
    await driver("ok", "verified");
    if (otherCityId !== cityId) await driver("other", "pending", { city: otherCityId });
  });

  afterAll(async () => {
    await truncate();
    await restoreRequiredDocumentTypes(sql, policy);
    await restoreCityBaseline(sql, cityHandle);
    await sql.end({ timeout: 5 });
  });

  it("غيرُ المسؤولِ مردودٌ ولا يتغيّرُ شيء", async () => {
    const [res] = await sql<{ result: Payload }[]>`
      select admin_verify_pending_drivers(${riderId}::uuid, null) as result
    `;
    expect(res?.result).toEqual({ ok: false, error: "NOT_ADMIN" });
    expect(await statusOf("p1")).toBe("pending");
  });

  it("حارسُ الوثائقِ حاكم: إلزامٌ غيرُ مستوفىً ⇒ لا توثيقَ ويُعَدُّ نقصاً", async () => {
    await pinRequiredDocumentTypes(sql, cityId, ["vehicle_registration"]);
    try {
      const [res] = await sql<{ result: Payload }[]>`
        select admin_verify_pending_drivers(${adminId}::uuid, ${cityId}::uuid) as result
      `;
      expect(res?.result.ok).toBe(true);
      expect(res?.result.verified).toBe(0);
      expect(res?.result.incomplete_documents).toBe(2);
      expect(res?.result.remaining).toBe(2);
      expect(await statusOf("p1")).toBe("pending");
    } finally {
      await pinRequiredDocumentTypes(sql, cityId, []);
    }
  });

  it("المدينةُ المحدَّدة: المنتظرون غيرُ المحظورين فيها وحدَهم", async () => {
    const [res] = await sql<{ result: Payload }[]>`
      select admin_verify_pending_drivers(${adminId}::uuid, ${cityId}::uuid) as result
    `;
    expect(res?.result).toMatchObject({
      ok: true,
      changed: true,
      verified: 2,
      incomplete_documents: 0,
      failed: 0,
      remaining: 0,
    });
    expect(await statusOf("p1")).toBe("verified");
    expect(await statusOf("p2")).toBe("verified");
    expect(await statusOf("rej")).toBe("rejected");
    expect(await statusOf("sus")).toBe("suspended");
    expect(await statusOf("blk")).toBe("pending");
    if (ids.other !== undefined) expect(await statusOf("other")).toBe("pending");
  });

  it("الشهرُ المجانيُّ بدأَ لكلِّ موثَّق، وسطرُ تدقيقٍ لكلٍّ وسطرٌ جامع", async () => {
    const [subs] = await sql<{ n: number }[]>`
      select count(*)::int as n from subscriptions
       where driver_id in (${ids.p1 ?? ""}::uuid, ${ids.p2 ?? ""}::uuid) and status = 'trialing'
    `;
    expect(subs?.n).toBe(2);
    const [per] = await sql<{ n: number }[]>`
      select count(*)::int as n from audit_log
       where action = 'admin.driver_verification_changed' and actor_user_id = ${adminId}::uuid
         and entity_id in (${ids.p1 ?? ""}::uuid, ${ids.p2 ?? ""}::uuid)
    `;
    expect(per?.n).toBe(2);
    const [bulk] = await sql<{ payload: Payload }[]>`
      select payload from audit_log
       where action = 'admin.drivers_bulk_verified' and actor_user_id = ${adminId}::uuid
       order by created_at desc limit 1
    `;
    expect(bulk?.payload).toMatchObject({ verified: 2, remaining: 0 });
  });

  it("بلا مدينة: يُكمِلُ المنتظرين في كلِّ المدن، ولا أحدَ ⇒ صفرٌ بلا تغيير", async () => {
    const [all] = await sql<{ result: Payload }[]>`
      select admin_verify_pending_drivers(${adminId}::uuid, null) as result
    `;
    expect(all?.result.ok).toBe(true);
    expect(all?.result.verified).toBe(ids.other === undefined ? 0 : 1);
    expect(await statusOf("blk")).toBe("pending");
    const [again] = await sql<{ result: Payload }[]>`
      select admin_verify_pending_drivers(${adminId}::uuid, null) as result
    `;
    expect(again?.result).toMatchObject({ ok: true, changed: false, verified: 0, remaining: 0 });
  });

  it("لا صلاحيةَ تنفيذٍ لـanon وauthenticated", async () => {
    const [row] = await sql<{ anon: boolean; auth: boolean }[]>`
      select has_function_privilege('anon', 'admin_verify_pending_drivers(uuid, uuid)', 'execute') as anon,
             has_function_privilege('authenticated', 'admin_verify_pending_drivers(uuid, uuid)', 'execute') as auth
    `;
    expect(row?.anon).toBe(false);
    expect(row?.auth).toBe(false);
  });
});
