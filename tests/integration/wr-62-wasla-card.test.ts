/**
 * الغرض: «بطاقةُ هويّتي» و«شبكتي» على قاعدةٍ حقيقيّةٍ (WR-62 · ADR 0325) — ما لا تقيسُه الوحدة:
 *   ــ `rotate_wasla_qr_token`: تحديثٌ ذرّيٌّ يُعيدُ الصفَّ، ونداءانِ متزامنانِ ⇒ إصدارانِ متتاليانِ
 *      بلا فقدِ زيادة، وصلاحيّةُ التنفيذِ لدورِ الخدمةِ وحدَه.
 *   ــ عبارةُ المعاينةِ الواحدةُ (`NETWORK_CONTACT_SQL`) تُرشِّحُ المحجوبَ والممحوَّ والطاقمَ في
 *      `where` نفسِها، فالحالاتُ السبعُ تُعيدُ `{ found: false }` نفسَه بعددِ استعلاماتٍ ثابت.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resolveNetworkContact } from "../../packages/application/identity/resolve-network-contact.ts";
import { waslaCodeFromBytes } from "../../packages/domain/identity/wasla-code.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createNetworkContactDirectory,
  createWaslaCardStore,
  createWaslaQrSigner,
} from "../../packages/infrastructure/identity/wasla-card-adapters.ts";
import { judgeWaslaQrSecret } from "../../packages/shared/config/wasla-qr-secret.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const QR_SECRET = "q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrTzBvGh";
const OTHER_SECRET = "Zr8Kp2Wq5Xv9Lm3Nt7Bc1Hd6Fg4Js0YaUeQiRoTwPyMxSnCb";

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفِّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = {
  driver: 991_620_001,
  rider: 991_620_002,
  blocked: 991_620_003,
  erasedFlag: 991_620_004,
  erased: 991_620_005,
  admin: 991_620_006,
} as const;

let sql: Sql;
let cityId = "";
const ids: Record<keyof typeof TG, string> = {
  driver: "",
  rider: "",
  blocked: "",
  erasedFlag: "",
  erased: "",
  admin: "",
};
const codes: Partial<Record<keyof typeof TG, string>> = {};

function signer() {
  const judged = judgeWaslaQrSecret(QR_SECRET);
  if (!judged.ok) throw new Error(judged.error);
  return createWaslaQrSigner(judged.value);
}

function otherSigner() {
  const judged = judgeWaslaQrSecret(OTHER_SECRET);
  if (!judged.ok) throw new Error(judged.error);
  return createWaslaQrSigner(judged.value);
}

/** يعدُّ العباراتِ التي يرسلُها المحوِّلُ فعلًا — لا نداءاتِ المنفذ. */
function counted(): { sql: Sql; count: () => number } {
  let n = 0;
  const proxy = new Proxy(sql, {
    get(target, property, receiver) {
      if (property === "unsafe") {
        return (...args: Parameters<Sql["unsafe"]>) => {
          n++;
          return target.unsafe(...args);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  return { sql: proxy, count: () => n };
}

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

async function cleanup(): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    select id from users where telegram_id in ${sql(Object.values(TG))} or city_id = ${cityId}
  `;
  for (const id of new Set([...Object.values(ids).filter(Boolean), ...rows.map((r) => r.id)])) {
    await sql`delete from user_consents where user_id = ${id}`;
    await sql`delete from audit_log where actor_user_id = ${id}`;
    await sql`delete from drivers where user_id = ${id}`;
    await sql`delete from riders where user_id = ${id}`;
    await sql`delete from wasla_identities where user_id = ${id}`;
    await sql`delete from users where id = ${id}`;
  }
  // الشواهدُ `restrict` على المدينة: تُحذَفُ قبلَها صراحةً.
  await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
}

describeIf("بطاقةُ وصلةَ ومعاينةُ «شبكتي» على قاعدةٍ حقيقيّة (WR-62)", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values ('wr62c', 'مدينة اختبار WR-62', 'WR-62 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id
    `;
    if (city === undefined) throw new Error("تعذّرَ تهيئةُ مدينةِ الاختبار");
    cityId = city.id;
    await cleanup();

    ids.driver = await insertUser(TG.driver, "driver", "  خالد  العتيبي");
    await sql`insert into drivers (user_id, city_id, verification_status) values (${ids.driver}, ${cityId}, 'verified')`;
    ids.rider = await insertUser(TG.rider, "rider", "سارة");
    ids.blocked = await insertUser(TG.blocked, "rider", "محجوب");
    await sql`update users set is_blocked = true where id = ${ids.blocked}`;
    ids.erasedFlag = await insertUser(TG.erasedFlag, "rider", "ممحو");
    // مُجهَّلٌ بقيدِ `users_erased_rows_carry_no_identity` وبقيَ صفُّ هويّتِه (حالةُ حمايةٍ في العمق:
    // المحوُ الكاملُ يحذفُ الصفَّ، وهذا يقيسُ أنَّ `erased_at` وحدَه يكفي للترشيح).
    await sql`update users set erased_at = now(), full_name = null, telegram_id = null where id = ${ids.erasedFlag}`;
    ids.erased = await insertUser(TG.erased, "rider", "ممحو كامل");
    ids.admin = await insertUser(TG.admin, "admin", "مشرف");
    for (const key of Object.keys(TG) as (keyof typeof TG)[]) codes[key] = await codeOf(ids[key]);
    const [erased] = await sql<
      { r: { ok: boolean } }[]
    >`select erase_my_account(${TG.erased}::bigint) as r`;
    expect(erased?.r.ok).toBe(true);
  });

  afterAll(async () => {
    await cleanup();
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from cities where code = 'wr62c'`;
    await sql.end();
  });

  it("الدالّةُ: الصلاحيّةُ لدورِ الخدمةِ وحدَه وبمسارِ بحثٍ ثابت", async () => {
    const rows = await sql<
      {
        anon: boolean;
        authenticated: boolean;
        service: boolean;
        definer: boolean;
        config: string[];
      }[]
    >`
      select has_function_privilege('anon', 'rotate_wasla_qr_token(uuid)', 'execute') as anon,
             has_function_privilege('authenticated', 'rotate_wasla_qr_token(uuid)', 'execute') as authenticated,
             has_function_privilege('service_role', 'rotate_wasla_qr_token(uuid)', 'execute') as service,
             p.prosecdef as definer, p.proconfig as config
        from pg_proc p where p.proname = 'rotate_wasla_qr_token'
    `;
    expect(rows[0]).toEqual({
      anon: false,
      authenticated: false,
      service: true,
      definer: true,
      config: ["search_path=public, pg_temp"],
    });
  });

  it("القراءةُ ثمَّ التدويرُ: الإصدارُ يزيدُ واللحظةُ تُختَمُ والمعرّفُ العامُّ ثابت", async () => {
    const store = createWaslaCardStore(sql);
    const before = await store.read(ids.rider);
    expect(before.ok && before.value).toEqual({
      waslaCode: codes.rider as string,
      qrTokenVersion: 1,
      qrRotatedAt: null,
    });
    const rotated = await store.rotate(ids.rider);
    if (!rotated.ok || rotated.value === null) throw new Error("تدويرٌ فاشل");
    expect(rotated.value.waslaCode).toBe(codes.rider as string);
    expect(rotated.value.qrTokenVersion).toBe(2);
    expect(rotated.value.qrRotatedAt).toBeInstanceOf(Date);
    const missing = await store.rotate("00000000-0000-4000-8000-000000000000");
    expect(missing.ok && missing.value).toBeNull();
  });

  it("نداءانِ متزامنانِ ⇒ إصدارانِ متتاليانِ بلا فقدِ زيادة", async () => {
    const store = createWaslaCardStore(sql);
    const start = await store.read(ids.driver);
    if (!start.ok || start.value === null) throw new Error("لا بطاقة");
    const base = start.value.qrTokenVersion;
    const [a, b] = await Promise.all([store.rotate(ids.driver), store.rotate(ids.driver)]);
    const versions = [a, b]
      .map((r) => (r.ok && r.value !== null ? r.value.qrTokenVersion : -1))
      .sort();
    expect(versions).toEqual([base + 1, base + 2]);
    const end = await store.read(ids.driver);
    expect(end.ok && end.value?.qrTokenVersion).toBe(base + 2);
  });

  it("المعاينةُ: الحقولُ الأربعةُ من عبارةٍ واحدة، والرمزُ الحاليُّ وحدَه يُقبَل", async () => {
    const probe = counted();
    const deps = { directory: createNetworkContactDirectory(probe.sql), signer: () => signer() };
    const byCode = await resolveNetworkContact(
      deps,
      { kind: "code", waslaCode: codes.driver as string },
      "ar",
    );
    expect(byCode.ok && byCode.value).toEqual({
      found: true,
      contact: {
        first_name: "خالد",
        role_badge: "driver",
        verification: "verified",
        city: "مدينة اختبار WR-62",
      },
    });
    const en = await resolveNetworkContact(
      deps,
      { kind: "code", waslaCode: codes.rider as string },
      "en",
    );
    expect(en.ok && en.value).toEqual({
      found: true,
      contact: {
        first_name: "سارة",
        role_badge: "rider",
        verification: null,
        city: "WR-62 Test City",
      },
    });
    const card = await createWaslaCardStore(sql).read(ids.driver);
    if (!card.ok || card.value === null) throw new Error("لا بطاقة");
    const current = signer().sign({
      waslaCode: codes.driver as string,
      version: card.value.qrTokenVersion,
    });
    const byQr = await resolveNetworkContact(deps, { kind: "qr", qrToken: current }, "ar");
    expect(byQr.ok && byQr.value.found).toBe(true);
    expect(probe.count()).toBe(3);
  });

  it("No Block Oracle: الحالاتُ السبعُ ⇒ { found: false } نفسُه، واستعلامٌ واحدٌ لكلِّ مسارٍ يبلغُ القاعدة", async () => {
    const card = await createWaslaCardStore(sql).read(ids.driver);
    if (!card.ok || card.value === null) throw new Error("لا بطاقة");
    const version = card.value.qrTokenVersion;
    const missing = waslaCodeFromBytes(new Uint8Array([0xfe, 0xed, 0xfa, 0xce, 0x01]));
    const cases = [
      { name: "1) غيرُ موجود", input: { kind: "code" as const, waslaCode: missing }, queries: 1 },
      {
        name: "2) ممحوٌّ له شاهد",
        input: { kind: "code" as const, waslaCode: codes.erased as string },
        queries: 1,
      },
      {
        name: "3) محجوب",
        input: { kind: "code" as const, waslaCode: codes.blocked as string },
        queries: 1,
      },
      {
        name: "4) مُعلَّمٌ ممحوًّا",
        input: { kind: "code" as const, waslaCode: codes.erasedFlag as string },
        queries: 1,
      },
      {
        name: "5) توقيعٌ خاطئ",
        input: {
          kind: "qr" as const,
          qrToken: otherSigner().sign({ waslaCode: codes.driver as string, version }),
        },
        queries: 0,
      },
      {
        name: "6) إصدارٌ أقدم",
        input: {
          kind: "qr" as const,
          qrToken: signer().sign({ waslaCode: codes.driver as string, version: version - 1 }),
        },
        queries: 1,
      },
      {
        name: "7) دورُ طاقم",
        input: { kind: "code" as const, waslaCode: codes.admin as string },
        queries: 1,
      },
    ];
    // الشاهدُ قائمٌ فعلًا للرمزِ الممحوِّ — فالحالةُ 2 ليست «غيرَ موجودٍ» متنكّرة.
    const [stone] = await sql<{ n: number }[]>`
      select count(*)::int as n from wasla_code_tombstones where code_hash = identity_hash(${codes.erased as string})
    `;
    expect(stone?.n).toBe(1);

    const bodies: string[] = [];
    for (const c of cases) {
      const probe = counted();
      const result = await resolveNetworkContact(
        { directory: createNetworkContactDirectory(probe.sql), signer: () => signer() },
        c.input,
        "ar",
      );
      if (!result.ok) throw new Error(`${c.name}: ${result.error}`);
      expect(probe.count()).toBe(c.queries);
      bodies.push(JSON.stringify(result.value));
    }
    expect(new Set(bodies)).toEqual(new Set(['{"found":false}']));
  });
});
