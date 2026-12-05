/**
 * الغرض: `WR-71` (ADR 0333) — قبولُ جسرِ القدراتِ **على قاعدةٍ حقيقيّة**: الاستعلامُ الفعليُّ لمحوّلِ
 *   القراءةِ (`VIEWER_ACCOUNT_SQL`) ومسارُ `GET /v1/me` الحقيقيُّ وجلسةٌ موقَّعةٌ حقيقيّة، ثمَّ جسرُ
 *   التطبيقِ المصغَّرِ والموجِّهُ على الجسمِ نفسِه.
 * الحالة: اختبار فعلي — يتخطّى بلا `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 * يُتوقع أن يستخدمه لاحقاً: CI (وظيفةُ التكامل على PG 17.5)
 * ملاحظات مستقبلية: لا يكتبُ إلّا في مدينةٍ خاصّةٍ به ويُنظِّفُ ما بذرَه.
 *
 * ما يثبتُه: (1) الراكبُ سطحُه `rider` وقدرتُه `rider` · (2) سائقٌ `pending` بلا قدرةِ `driver`
 * وسطحُه سطحُ السائقِ لوثائقِه، و`verified` يمنحُها · (3) اسمُ البوتِ في الجلسةِ لا يغيّرُ شيئًا ·
 * (6) المحجوبُ `403` فلا سياقَ يصلُ الجسرَ · (7) لا قدرةَ لتاجرٍ ولا لمقدّمِ خدمة ·
 * (8) الحقولُ القديمةُ كما هي.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createMeRoutes } from "../../apps/gateway/src/routes/me.ts";
import { readAppContext } from "../../apps/miniapp/src/identity/capability-bridge.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createViewerAccountReader } from "../../packages/infrastructure/identity/viewer-account.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const SECRET = "test-only-session-signing-secret-wr71-0123456789";
const TG_RIDER = 991_710_001;
const TG_PENDING = 991_710_002;
const TG_VERIFIED = 991_710_003;
const TG_BLOCKED = 991_710_004;
const ALL_TG = [TG_RIDER, TG_PENDING, TG_VERIFIED, TG_BLOCKED];

let sql: Sql;
let cityId = "";

function tokenFor(telegramId: number, bot: "rider" | "driver"): string {
  const now = Date.now();
  const issued = createMiniAppSessionIssuer({ secret: SECRET }).issue(
    { telegramUserId: String(telegramId), bot, authDateSeconds: Math.floor(now / 1000) },
    now,
  );
  if (!issued.ok) throw new Error("إصدار فاشل");
  return issued.value.accessToken;
}

async function me(
  telegramId: number,
  bot: "rider" | "driver",
): Promise<{ status: number; json: Record<string, unknown> }> {
  const app = createMeRoutes({
    viewer: {
      sessions: createMiniAppSessionReader(SECRET),
      accounts: createViewerAccountReader(sql),
      now: () => new Date(),
    },
  });
  const response = await app.fetch(
    new Request("http://localhost/v1/me?active_surface=admin&capabilities=merchant", {
      headers: {
        authorization: `Bearer ${tokenFor(telegramId, bot)}`,
        // مدخلاتُ عميلٍ مُصنَّعةٌ — لا يقرؤها المسارُ أصلًا.
        "x-wasla-capabilities": "driver,merchant",
        "x-wasla-surface": "admin",
      },
    }),
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

async function seedUser(telegramId: number, role: string, blocked = false): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code, is_blocked)
    values (${telegramId}, ${cityId}, ${role}, ${`اختبار ${telegramId}`}, 'ar', ${blocked})
    returning id
  `;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  return row.id;
}

async function cleanup(): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    select id from users where telegram_id in ${sql(ALL_TG)} or city_id = ${cityId}
  `;
  for (const { id } of rows) {
    await sql`delete from drivers where user_id = ${id}`;
    await sql`delete from riders where user_id = ${id}`;
    await sql`delete from wasla_identities where user_id = ${id}`;
    await sql`delete from users where id = ${id}`;
  }
  await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
}

describeIf("WR-71: جسرُ القدراتِ على قاعدةٍ حقيقيّة (ADR 0333)", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values ('wr71', 'مدينة اختبار WR-71', 'WR-71 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id
    `;
    if (city === undefined) throw new Error("تعذّرَ بذرُ المدينة");
    cityId = city.id;
    await cleanup();

    const rider = await seedUser(TG_RIDER, "rider");
    await sql`insert into riders (user_id, city_id) values (${rider}, ${cityId})`;
    const pending = await seedUser(TG_PENDING, "driver");
    await sql`
      insert into drivers (city_id, user_id, verification_status, vehicle_type, plate_number)
      values (${cityId}, ${pending}, 'pending'::verification_status, 'سيدان', 'ق ب ل 7101')
    `;
    const verified = await seedUser(TG_VERIFIED, "driver");
    await sql`
      insert into drivers (city_id, user_id, verification_status, vehicle_type, plate_number)
      values (${cityId}, ${verified}, 'verified'::verification_status, 'سيدان', 'ق ب ل 7102')
    `;
    const blocked = await seedUser(TG_BLOCKED, "rider", true);
    await sql`insert into riders (user_id, city_id) values (${blocked}, ${cityId})`;
  });

  afterAll(async () => {
    await cleanup();
    await sql`delete from cities where id = ${cityId}`;
    await sql.end();
  });

  it("(1) الراكبُ: سطحُ `rider` وقدرةُ `rider`، والجسرُ يقبلُ الجسمَ والحقولُ القديمةُ كما هي", async () => {
    const { status, json } = await me(TG_RIDER, "rider");
    expect(status).toBe(200);
    expect(json.role).toBe("rider");
    expect(json.status).toBe("active");
    expect(json.languageCode).toBe("ar");
    expect(json.active_surface).toBe("rider");
    expect(json.capabilities).toEqual(["rider"]);
    expect(json.capability_contract).toBe(1);
    expect(typeof json.wasla_code).toBe("string");
    const bridged = readAppContext(json, "rider", "active");
    expect(bridged.ok && bridged.context.surface).toBe("rider");
  });

  it("(2) سائقٌ `pending`: سطحُ السائقِ لوثائقِه **بلا قدرةِ `driver`**؛ و`verified` يمنحُها", async () => {
    const pending = await me(TG_PENDING, "driver");
    expect(pending.status).toBe(200);
    expect(pending.json.active_surface).toBe("driver");
    expect(pending.json.capabilities).toEqual([]);
    const bridged = readAppContext(pending.json, "driver", "active");
    expect(bridged.ok && bridged.context.capabilities).toEqual([]);

    const verified = await me(TG_VERIFIED, "driver");
    expect(verified.json.capabilities).toEqual(["driver"]);
  });

  it("(2-ب) تغييرُ التوثيقِ في القاعدةِ وحدَه يغيّرُ القدرة — لا قيمةَ عميلٍ", async () => {
    await sql`
      update drivers set verification_status = 'suspended'::verification_status
       where user_id = (select id from users where telegram_id = ${TG_VERIFIED})
    `;
    expect((await me(TG_VERIFIED, "driver")).json.capabilities).toEqual([]);
    await sql`
      update drivers set verification_status = 'verified'::verification_status
       where user_id = (select id from users where telegram_id = ${TG_VERIFIED})
    `;
    expect((await me(TG_VERIFIED, "driver")).json.capabilities).toEqual(["driver"]);
  });

  it("(3) اسمُ البوتِ في الجلسةِ لا يغيّرُ السطحَ ولا القدراتِ ولا الهويّة", async () => {
    for (const tg of [TG_RIDER, TG_PENDING, TG_VERIFIED]) {
      const viaRider = await me(tg, "rider");
      const viaDriver = await me(tg, "driver");
      expect(viaDriver).toEqual(viaRider);
    }
  });

  it("(4) مدخلاتُ العميلِ (استعلامٌ ورؤوسٌ) لا تمنحُ سطحًا ولا قدرة", async () => {
    const { json } = await me(TG_RIDER, "rider");
    expect(json.active_surface).toBe("rider");
    expect(json.capabilities).toEqual(["rider"]);
  });

  it("(6) المحجوبُ `403 ACCOUNT_BLOCKED` من البوتَين — لا جسمَ يصلُ الجسرَ", async () => {
    for (const bot of ["rider", "driver"] as const) {
      const { status, json } = await me(TG_BLOCKED, bot);
      expect(status).toBe(403);
      expect(json).toEqual({ ok: false, error: "ACCOUNT_BLOCKED" });
      expect(readAppContext(json, "rider", "active").ok).toBe(false);
    }
  });

  it("(7) لا قدرةَ تاجرٍ ولا مقدّمِ خدمةٍ لأيِّ حساب", async () => {
    for (const tg of [TG_RIDER, TG_PENDING, TG_VERIFIED]) {
      const caps = (await me(tg, "rider")).json.capabilities as string[];
      expect(caps).not.toContain("merchant");
      expect(caps).not.toContain("service_provider");
    }
  });
});
