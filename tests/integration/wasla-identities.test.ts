/**
 * الغرض: معرّفُ وصلةَ على قاعدةٍ حقيقيّةٍ (WR-60 · ADR 0322) — ما لا يقيسُه اختبارُ وحدةٍ:
 *   ــ **تطابقُ SQL وTypeScript حرفًا**: `wasla_code_check_char` و`wasla_code_from_bytes`
 *      تُقابَلانِ بالمتّجهاتِ المشتركةِ نفسِها التي يقرؤها `tests/unit/wasla-code.test.ts`.
 *   ــ المُشغِّلُ يُسنِدُ رمزًا قانونيًّا عندَ كلِّ إدراجٍ في `users`، والإسنادُ متساوي القوى.
 *   ــ **إعادةُ المحاولةِ محدودةٌ**: تصادمٌ مُصطنَعٌ يُعادُ ثمَّ ينجحُ، وتصادمٌ دائمٌ يُرفَعُ
 *      `WASLA_CODE_EXHAUSTED` بعدَ ثماني محاولاتٍ بالضبطِ — لا حلقةَ بلا نهاية.
 *   ــ المحوُ يحذفُ الصفَّ ويذكرُه الإيصالُ، والتنزيلُ يحملُ قسمَ `waslaIdentity`.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 *
 * ما لا يُقاسُ ههنا: `RLS` (الاتصالُ بالمالكِ)، ورمزُ QR (لا يُخزَّنُ؛ مقيسٌ في الوحدة).
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  WASLA_CODE_PATTERN,
  waslaCheckCharacter,
  waslaCodeFromBytes,
} from "../../packages/domain/identity/wasla-code.ts";
import vectors from "../../packages/domain/identity/wasla-code.vectors.json";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفِّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG_A = 991_600_001;
const TG_B = 991_600_002;
const TG_C = 991_600_003;
const TG_ERASE = 991_600_004;
const ALL_TG = [TG_A, TG_B, TG_C, TG_ERASE];

let sql: Sql;
let cityId = "";
/** المحوُ يُفرِّغُ `telegram_id` والاسمَ، فالتنظيفُ يتتبّعُ `users.id` لا معرّفَ تيليجرام. */
const created: string[] = [];

/** يُرفَعُ ليُلغيَ المعاملةَ عن قصدٍ — فلا يبقى بديلُ `generate_wasla_code` المُصطنَع. */
class Rollback extends Error {}

/** استعلامُ `postgres` كسولٌ لا يُنفَّذُ حتّى يُنتظَر — فيُغلَّفُ بوعدٍ حقيقيٍّ لـ`rejects`. */
async function run(q: () => PromiseLike<unknown>): Promise<void> {
  await q();
}

async function insertUser(tx: Sql, telegramId: number, role = "rider"): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${telegramId}, ${cityId}, ${role}, ${`اختبار ${telegramId}`}, 'ar')
    returning id
  `;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  created.push(row.id);
  return row.id;
}

async function cleanup(): Promise<void> {
  // مدينةُ الملفِّ خاصّةٌ به: كلُّ صفٍّ فيها بذرُه هوَ، ومنها ما محاه فلا معرّفَ له.
  const rows = await sql<{ id: string }[]>`
    select id from users where telegram_id in ${sql(ALL_TG)} or city_id = ${cityId}
  `;
  for (const id of new Set([...created, ...rows.map((r) => r.id)])) {
    await sql`delete from user_consents where user_id = ${id}`;
    await sql`delete from audit_log where actor_user_id = ${id}`;
    await sql`delete from riders where user_id = ${id}`;
    await sql`delete from wasla_identities where user_id = ${id}`;
    await sql`delete from users where id = ${id}`;
  }
  // حذفُ `wasla_identities` أعلاه يكتبُ تجزئاتِه بالمُشغِّل؛ ومدينةُ الملفِّ خاصّةٌ به.
  await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
}

describeIf("معرّفُ وصلةَ على قاعدةٍ حقيقيّةٍ (WR-60)", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values ('wr60', 'مدينة اختبار WR-60', 'WR-60 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id
    `;
    if (city === undefined) throw new Error("تعذّرَ تهيئةُ مدينةِ الاختبار");
    cityId = city.id;
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from cities where code = 'wr60'`;
    await sql.end();
  });

  it("الأبجديّةُ في SQL هيَ أبجديّةُ TypeScript حرفًا", async () => {
    const [row] = await sql<{ a: string }[]>`select wasla_code_alphabet() as a`;
    expect(row?.a).toBe(vectors.alphabet);
  });

  it("حرفُ التحقّقِ: SQL = TypeScript = المتّجهات", async () => {
    for (const v of vectors.check_char) {
      const [row] = await sql<{ c: string }[]>`select wasla_code_check_char(${v.payload}) as c`;
      expect(row?.c).toBe(v.check);
      expect(waslaCheckCharacter(v.payload)).toBe(v.check);
    }
  });

  it("الترميزُ من البايتات: SQL = TypeScript = المتّجهات", async () => {
    for (const v of vectors.encode) {
      const [row] = await sql<{ c: string }[]>`
        select wasla_code_from_bytes(decode(${v.bytes_hex}, 'hex')) as c
      `;
      expect(row?.c).toBe(v.code);
      expect(waslaCodeFromBytes(Uint8Array.from(Buffer.from(v.bytes_hex, "hex")))).toBe(v.code);
    }
  });

  it("الترميزُ يرفضُ طولًا غيرَ خمسةِ بايتات", async () => {
    await expect(
      run(() => sql`select wasla_code_from_bytes(decode('00', 'hex'))`),
    ).rejects.toThrow();
  });

  it("مئتا رمزٍ عشوائيٍّ من `gen_random_bytes` كلُّها قانونيّةٌ ويقبلُها `CHECK` الجدول", async () => {
    const rows = await sql<
      { c: string }[]
    >`select generate_wasla_code() as c from generate_series(1, 200)`;
    for (const { c } of rows) expect(c).toMatch(WASLA_CODE_PATTERN);
    expect(new Set(rows.map((r) => r.c)).size).toBe(200);
  });

  it("المُشغِّلُ يُسنِدُ رمزًا عندَ الإدراج، والإسنادُ الثاني يُعيدُ القائمَ", async () => {
    const userId = await insertUser(sql, TG_A);
    const [row] = await sql<{ wasla_code: string; qr_token_version: number; city_id: string }[]>`
      select wasla_code, qr_token_version, city_id from wasla_identities where user_id = ${userId}
    `;
    expect(row?.wasla_code).toMatch(WASLA_CODE_PATTERN);
    expect(row?.qr_token_version).toBe(1);
    expect(row?.city_id).toBe(cityId);
    const [again] = await sql<{ c: string }[]>`select assign_wasla_identity(${userId}::uuid) as c`;
    expect(again?.c).toBe(row?.wasla_code);
    const [count] = await sql<{ n: number }[]>`
      select count(*)::int as n from wasla_identities where user_id = ${userId}
    `;
    expect(count?.n).toBe(1);
  });

  it("مستخدمٌ غيرُ موجودٍ يُرفَضُ ولا يُكتَبُ صفّ", async () => {
    await expect(
      run(() => sql`select assign_wasla_identity('00000000-0000-4000-8000-000000000000'::uuid)`),
    ).rejects.toThrow(/WASLA_IDENTITY_UNKNOWN_USER/);
  });

  it("إعادةُ المحاولةِ: ثلاثةُ تصادماتٍ ثمَّ نجاحٌ في الرابعة", async () => {
    await expect(
      sql.begin(async (tx) => {
        const [taken] = await tx<{ c: string }[]>`
          select wasla_code as c from wasla_identities
           where user_id = (select id from users where telegram_id = ${TG_A})
        `;
        if (taken === undefined) throw new Error("لا رمزَ مأخوذ");
        await tx`create temporary sequence wr60_attempts`;
        await tx.unsafe(`
          create or replace function pg_temp.wr60_fake() returns text language sql volatile as
          $f$ select case when nextval('wr60_attempts') <= 3 then '${taken.c}'
                          else wasla_code_from_bytes(gen_random_bytes(5)) end $f$
        `);
        await tx.unsafe(`
          create or replace function generate_wasla_code() returns text language sql volatile
          set search_path = public, extensions, pg_temp as $f$ select pg_temp.wr60_fake() $f$
        `);
        const userId = await insertUser(tx as unknown as Sql, TG_B);
        const [row] = await tx<{ c: string }[]>`
          select wasla_code as c from wasla_identities where user_id = ${userId}
        `;
        expect(row?.c).toMatch(WASLA_CODE_PATTERN);
        expect(row?.c).not.toBe(taken.c);
        const [seq] = await tx<{ n: string }[]>`select last_value::text as n from wr60_attempts`;
        expect(seq?.n).toBe("4");
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
  });

  it("إعادةُ المحاولةِ محدودةٌ: تصادمٌ دائمٌ يُرفَعُ بعدَ ثماني محاولاتٍ بالضبط", async () => {
    await expect(
      sql.begin(async (tx) => {
        const [taken] = await tx<{ c: string }[]>`
          select wasla_code as c from wasla_identities
           where user_id = (select id from users where telegram_id = ${TG_A})
        `;
        if (taken === undefined) throw new Error("لا رمزَ مأخوذ");
        await tx`create temporary sequence wr60_attempts`;
        await tx.unsafe(`
          create or replace function pg_temp.wr60_fake() returns text language sql volatile as
          $f$ select '${taken.c}' || substr(nextval('wr60_attempts')::text, 1, 0) $f$
        `);
        await tx.unsafe(`
          create or replace function generate_wasla_code() returns text language sql volatile
          set search_path = public, extensions, pg_temp as $f$ select pg_temp.wr60_fake() $f$
        `);
        let message = "";
        try {
          await tx`savepoint before_insert`;
          await insertUser(tx as unknown as Sql, TG_C);
        } catch (e) {
          message = e instanceof Error ? e.message : String(e);
          await tx`rollback to savepoint before_insert`;
        }
        expect(message).toContain("WASLA_CODE_EXHAUSTED");
        const [seq] = await tx<{ n: string }[]>`select last_value::text as n from wr60_attempts`;
        expect(seq?.n).toBe("8");
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    // المعاملةُ أُلغيَت: الدالّةُ الأصليّةُ باقيةٌ وتُعطي رمزًا عشوائيًّا.
    const [row] = await sql<{ c: string }[]>`select generate_wasla_code() as c`;
    expect(row?.c).toMatch(WASLA_CODE_PATTERN);
  });

  it("التنزيلُ يحملُ `waslaIdentity` بلا معرّفاتٍ داخليّة، والمحوُ يحذفُ الصفَّ ويذكرُه الإيصال", async () => {
    const userId = await insertUser(sql, TG_ERASE);
    await sql`insert into riders (user_id, city_id) values (${userId}, ${cityId}) on conflict do nothing`;
    const [code] = await sql<{ c: string }[]>`
      select wasla_code as c from wasla_identities where user_id = ${userId}
    `;

    const [exp] = await sql<{ r: Record<string, unknown> }[]>`
      select export_my_data(${TG_ERASE}::bigint) as r
    `;
    const sections = exp?.r.sections as Record<string, Record<string, unknown>> | undefined;
    const section = sections?.waslaIdentity;
    expect(section?.wasla_code).toBe(code?.c);
    expect(section?.qr_token_version).toBe(1);
    expect(Object.keys(section ?? {}).sort()).toEqual(
      ["created_at", "qr_rotated_at", "qr_token_version", "wasla_code"].sort(),
    );

    const [erased] = await sql<
      { r: { ok: boolean; receipt: { erased: Record<string, number> } } }[]
    >`
      select erase_my_account(${TG_ERASE}::bigint) as r
    `;
    expect(erased?.r.ok).toBe(true);
    expect(erased?.r.receipt.erased.waslaIdentity).toBe(1);
    const [left] = await sql<{ n: number }[]>`
      select count(*)::int as n from wasla_identities where user_id = ${userId}
    `;
    expect(left?.n).toBe(0);

    // منعُ إعادةِ الاستعمال: المحوُ ترك تجزئةَ الرمزِ وحدَها — لا `user_id` ولا رمزًا خامًّا.
    const columns = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'wasla_code_tombstones'
       order by column_name
    `;
    expect(columns.map((c) => c.column_name)).toEqual(["city_id", "code_hash", "retired_at"]);
    const [stone] = await sql<{ hash_matches: boolean; raw_absent: boolean }[]>`
      select t.code_hash = identity_hash(${code?.c ?? ""}) as hash_matches,
             t.code_hash <> ${code?.c ?? ""} as raw_absent
        from wasla_code_tombstones t
       where t.code_hash = identity_hash(${code?.c ?? ""})
    `;
    expect(stone).toEqual({ hash_matches: true, raw_absent: true });
  });

  it("الرمزُ الممحوُّ لا يُعادُ إسنادُه: يُرفَضُ داخلَ حدِّ المحاولاتِ ثمَّ يُسنَدُ غيرُه", async () => {
    await expect(
      sql.begin(async (tx) => {
        const retired = "WSL-0000-0000-0";
        await tx`
          insert into wasla_code_tombstones (code_hash, city_id)
          values (identity_hash(${retired}), ${cityId})
        `;
        await tx`create temporary sequence wr60_attempts`;
        await tx.unsafe(`
          create or replace function pg_temp.wr60_fake() returns text language sql volatile as
          $f$ select case when nextval('wr60_attempts') <= 2 then '${retired}'
                          else wasla_code_from_bytes(gen_random_bytes(5)) end $f$
        `);
        await tx.unsafe(`
          create or replace function generate_wasla_code() returns text language sql volatile
          set search_path = public, extensions, pg_temp as $f$ select pg_temp.wr60_fake() $f$
        `);
        const userId = await insertUser(tx as unknown as Sql, TG_B);
        const [row] = await tx<{ c: string }[]>`
          select wasla_code as c from wasla_identities where user_id = ${userId}
        `;
        expect(row?.c).toMatch(WASLA_CODE_PATTERN);
        expect(row?.c).not.toBe(retired);
        const [seq] = await tx<{ n: string }[]>`select last_value::text as n from wr60_attempts`;
        expect(seq?.n).toBe("3");
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
  });

  it("والرمزُ الممحوُّ يستهلكُ الحدَّ نفسَه: ثماني محاولاتٍ ثمَّ `WASLA_CODE_EXHAUSTED`", async () => {
    await expect(
      sql.begin(async (tx) => {
        const retired = "WSL-0000-0000-0";
        await tx`
          insert into wasla_code_tombstones (code_hash, city_id)
          values (identity_hash(${retired}), ${cityId})
        `;
        await tx`create temporary sequence wr60_attempts`;
        await tx.unsafe(`
          create or replace function pg_temp.wr60_fake() returns text language sql volatile as
          $f$ select '${retired}' || substr(nextval('wr60_attempts')::text, 1, 0) $f$
        `);
        await tx.unsafe(`
          create or replace function generate_wasla_code() returns text language sql volatile
          set search_path = public, extensions, pg_temp as $f$ select pg_temp.wr60_fake() $f$
        `);
        let message = "";
        try {
          await tx`savepoint before_insert`;
          await insertUser(tx as unknown as Sql, TG_C);
        } catch (e) {
          message = e instanceof Error ? e.message : String(e);
          await tx`rollback to savepoint before_insert`;
        }
        expect(message).toContain("WASLA_CODE_EXHAUSTED");
        const [seq] = await tx<{ n: string }[]>`select last_value::text as n from wr60_attempts`;
        expect(seq?.n).toBe("8");
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
  });

  it("جدولُ المنعِ يرفضُ الرمزَ الخامَّ: لا يُقبَلُ إلّا ٦٤ خانةً ستّعشريّة", async () => {
    await expect(
      run(
        () => sql`
          insert into wasla_code_tombstones (code_hash, city_id)
          values ('WSL-0000-0000-0', ${cityId})
        `,
      ),
    ).rejects.toThrow(/wasla_code_tombstones_hash_only/);
  });
});
