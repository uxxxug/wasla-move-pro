/**
 * الغرض: هويّةُ بوتِ الشركاءِ على قاعدةٍ حقيقيّةٍ (`WR-46` · `ADR 0309`) — جلسةٌ موقَّعةٌ ببوتِ
 *   الشركاءِ تفتحُ لوحةَ الشركاءِ القائمةَ (`/v1/referral/panel` · `/v1/partner/register`) وتربطُ:
 *   ١) مسوّقاً مستقلّاً بلا حسابِ سائقٍ ولا عميلٍ (ولا يُنشأُ له صفُّ `users`)،
 *   ٢) سائقاً قائماً بسجلِّ شريكٍ سائقٍ واحدٍ — بلا سائقٍ مكرَّرٍ ولا مسوّقٍ ثانٍ،
 *   ٣) عميلاً قائماً بمسوّقٍ مستقلٍّ على هويّةِ تيليجرامِه نفسِها — بلا عميلٍ مكرَّرٍ.
 *   وجلسةُ الشركاءِ نفسُها مرفوضةٌ في مساراتِ التسجيلِ والسائقِ (`WRONG_AUDIENCE`).
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createReferralRoutes } from "../../apps/gateway/src/routes/referral.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createCityDirectory } from "../../packages/infrastructure/geo/city-directory.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createReferralStore } from "../../packages/infrastructure/referral/referral-store.ts";
import {
  type ActiveCityHandle,
  ensureActiveCity,
  restoreCityBaseline,
} from "../support/active-city.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const INDEPENDENT_TG = "900004601";
const DRIVER_TG = "900004602";
const RIDER_TG = "900004603";

let sql: Sql;
let cityHandle: ActiveCityHandle | undefined;
let cityId = "";
let app: ReturnType<typeof createReferralRoutes>;
const issuer = createMiniAppSessionIssuer({ secret: SESSION_SECRET });

function partnersToken(telegramUserId: string): string {
  const issued = issuer.issue(
    { telegramUserId, bot: "partners", authDateSeconds: Math.floor(Date.now() / 1000) },
    Date.now(),
  );
  if (!issued.ok) throw new Error("تعذّر إصدارُ جلسةِ الاختبار");
  return issued.value.accessToken;
}

async function call(
  path: string,
  token: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function cleanup(): Promise<void> {
  await sql`delete from referral_codes where marketer_id in
              (select id from referral_marketers where telegram_id between 900004601 and 900004603)`;
  await sql`delete from referral_marketers where telegram_id between 900004601 and 900004603`;
  await sql`delete from drivers where user_id in
              (select id from users where telegram_id between 900004601 and 900004603)`;
  await sql`delete from users where telegram_id between 900004601 and 900004603`;
}

describeIf("WR-46 · هويّةُ بوتِ الشركاءِ على اللوحةِ القائمة", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    cityHandle = await ensureActiveCity(sql);
    cityId = cityHandle.cityId;
    await cleanup();
    const [driverUser] = await sql<{ id: string }[]>`
      insert into users (city_id, telegram_id, full_name, phone, role, language_code)
      values (${cityId}, ${DRIVER_TG}::bigint, 'سائق قائم', '+966500046020', 'driver'::user_role, 'ar')
      returning id`;
    await sql`insert into drivers (city_id, user_id, verification_status)
              values (${cityId}, ${driverUser?.id ?? null}, 'verified'::verification_status)`;
    await sql`
      insert into users (city_id, telegram_id, full_name, phone, role, language_code)
      values (${cityId}, ${RIDER_TG}::bigint, 'عميل قائم', '+966500046030', 'rider'::user_role, 'ar')`;
    const store = createReferralStore(sql);
    app = createReferralRoutes({
      referrals: store,
      cities: createCityDirectory(sql),
      panel: {
        sessions: createMiniAppSessionReader(SESSION_SECRET, { allowPartners: true }),
        referrals: store,
        links: async () => ({
          landingBaseUrl: "https://app.example.com",
          riderBotUsername: "ODD_R_BOT",
          driverBotUsername: "ODD_D_BOT",
        }),
        now: () => new Date(),
      },
    });
  });

  afterAll(async () => {
    await cleanup();
    await restoreCityBaseline(sql, cityHandle);
    await sql.end();
  });

  it("مسوّقٌ مستقلٌّ بلا حسابٍ: NOT_A_MARKETER ← تسجيلٌ ← لوحةٌ مستقلّةٌ — ولا صفَّ users", async () => {
    const token = partnersToken(INDEPENDENT_TG);
    expect((await call("/v1/referral/panel", token)).json.error).toBe("NOT_A_MARKETER");
    const reg = await call("/v1/partner/register", token, {
      fullName: "مسوق مستقل",
      cityId,
      phone: "+966500046010",
      termsAccepted: true,
    });
    expect(reg.status).toBe(201);
    expect(reg.json.created).toBe(true);
    const panel = await call("/v1/referral/panel", token);
    expect(panel.status).toBe(200);
    expect((panel.json.summary as { marketerKind?: string }).marketerKind).toBe("independent");
    const users = await sql`select 1 from users where telegram_id = ${INDEPENDENT_TG}::bigint`;
    expect(users.length).toBe(0);
    // تسجيلٌ ثانٍ لا يُنشئُ مسوّقاً ثانياً.
    const again = await call("/v1/partner/register", token, {
      fullName: "مسوق مستقل",
      cityId,
      termsAccepted: true,
    });
    expect(again.json.created).toBe(false);
  });

  it("سائقٌ قائمٌ: اللوحةُ تربطُه بسجلِّ شريكٍ سائقٍ واحدٍ — بلا سائقٍ مكرَّر", async () => {
    const token = partnersToken(DRIVER_TG);
    const first = await call("/v1/referral/panel", token);
    expect(first.status).toBe(200);
    expect((first.json.summary as { marketerKind?: string }).marketerKind).toBe("driver");
    const second = await call("/v1/referral/panel", token);
    expect((second.json.summary as { code?: string }).code).toBe(
      (first.json.summary as { code?: string }).code,
    );
    const counts = await sql<{ drivers: number; users: number; marketers: number }[]>`
      select (select count(*)::int from drivers d join users u on u.id = d.user_id
               where u.telegram_id = ${DRIVER_TG}::bigint) as drivers,
             (select count(*)::int from users where telegram_id = ${DRIVER_TG}::bigint) as users,
             (select count(*)::int from referral_marketers
               where telegram_id = ${DRIVER_TG}::bigint) as marketers`;
    expect(counts[0]).toEqual({ drivers: 1, users: 1, marketers: 1 });
  });

  it("عميلٌ قائمٌ: يسجّلُ مستقلّاً على هويّتِه — بلا عميلٍ مكرَّرٍ ولا تغييرِ دورِه", async () => {
    const token = partnersToken(RIDER_TG);
    expect((await call("/v1/referral/panel", token)).json.error).toBe("NOT_A_MARKETER");
    const reg = await call("/v1/partner/register", token, {
      fullName: "عميل قائم",
      cityId,
      termsAccepted: true,
    });
    expect(reg.status).toBe(201);
    const rows = await sql<{ users: number; role: string; marketers: number }[]>`
      select (select count(*)::int from users where telegram_id = ${RIDER_TG}::bigint) as users,
             (select role::text from users where telegram_id = ${RIDER_TG}::bigint) as role,
             (select count(*)::int from referral_marketers
               where telegram_id = ${RIDER_TG}::bigint) as marketers`;
    expect(rows[0]).toEqual({ users: 1, role: "rider", marketers: 1 });
  });

  it("جلسةُ الشركاءِ مرفوضةٌ في القارئِ العامِّ (مساراتُ التسجيلِ والسائقِ)", () => {
    const general = createMiniAppSessionReader(SESSION_SECRET);
    const read = general.readSync(partnersToken(INDEPENDENT_TG), Date.now());
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.error.reason).toBe("WRONG_AUDIENCE");
  });
});
