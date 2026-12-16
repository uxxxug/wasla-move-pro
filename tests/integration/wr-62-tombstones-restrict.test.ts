/**
 * الغرض: الخطةُ B على قاعدةٍ حقيقيّةٍ (WR-62 · ADR 0325 · ملحق ADR 0322) — شواهدُ رموزِ
 *   وصلةَ لا تُحذَفُ تتاليًا مع مدينتِها:
 *   ــ **الضابطُ السلبيّ**: ما دامَ `cascade` و`restrict` متعايشَينِ يمرُّ حذفُ المدينةِ ويضيعُ
 *      الشاهد — وهذا سببُ تقديمِ طورِ `contract` على `validate` (ترويسةُ ملفِّ التبديل).
 *   ــ (أ) بعدَ ملفِّ التبديلِ الذرّيِّ، (ب) بعدَ ملفِّ `validate`، (ج) بعدَ تطبيقِ الملفَّينِ
 *      مرّتين: حذفُ مدينةٍ لها شاهدٌ يُرفَضُ بـ`23503` (PostgreSQL 17) أو `23001` (18)، والصفُّ باقٍ، و`code_hash` فريدٌ
 *      عالميًّا بين مدينتَين (`23505`)، وقيدٌ أجنبيٌّ واحدٌ `restrict` و`RLS` قائم.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`. كلُّه داخلَ معاملةٍ واحدةٍ تُلغى
 *   عن قصدٍ في آخرِه، فلا يبقى في القاعدةِ المشتركةِ قيدٌ ولا صفٌّ من الاختبار.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import type { TransactionSql } from "postgres";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { readMigrations } from "../../scripts/migrate.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const MIGRATIONS = join(import.meta.dir, "../../supabase/migrations");
const SWAP = "20261130120100_wr_62_tombstones_city_restrict_swap.sql";
const VALIDATE = "20261130120200_wr_62_tombstones_city_restrict_validate.sql";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

class Rollback extends Error {}

let sql: Sql;

function statementsOf(name: string): readonly string[] {
  const file = readMigrations(MIGRATIONS).find((f) => f.name === name);
  if (file === undefined) throw new Error(`لا هجرةَ باسمِ ${name}`);
  // المعاملةُ ملكُ المُطبِّقِ في الإنتاج؛ وههنا يملكُها الاختبارُ نفسُه (معاملةٌ أمٌّ تُلغى).
  expect(file.transactional).toBe(true);
  return file.statements;
}

type Tx = TransactionSql;

async function apply(tx: Tx, name: string): Promise<void> {
  for (const statement of statementsOf(name)) await tx.unsafe(statement);
}

async function errorCodeOf(tx: Tx, statement: () => PromiseLike<unknown>): Promise<string | null> {
  try {
    await tx.savepoint(async () => {
      await statement();
    });
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "UNKNOWN";
  }
}

async function foreignKeys(
  tx: Tx,
): Promise<{ conname: string; confdeltype: string; convalidated: boolean }[]> {
  return tx<{ conname: string; confdeltype: string; convalidated: boolean }[]>`
    select conname, confdeltype::text as confdeltype, convalidated
      from pg_constraint
     where conrelid = 'public.wasla_code_tombstones'::regclass and contype = 'f'
     order by conname
  `;
}

async function seedCities(tx: Tx): Promise<{ a: string; b: string }> {
  const rows = await tx<{ id: string; code: string }[]>`
    insert into cities (code, name_ar, name_en, is_active)
    values ('wr62a', 'مدينة اختبار WR-62 أ', 'WR-62 Test City A', false),
           ('wr62b', 'مدينة اختبار WR-62 ب', 'WR-62 Test City B', false)
    returning id, code
  `;
  const a = rows.find((r) => r.code === "wr62a")?.id;
  const b = rows.find((r) => r.code === "wr62b")?.id;
  if (a === undefined || b === undefined) throw new Error("تعذّرَ بذرُ المدينتَين");
  await tx`insert into wasla_code_tombstones (code_hash, city_id) values (${HASH_A}, ${a})`;
  return { a, b };
}

/**
 * رمزُ رفضِ `ON DELETE RESTRICT` بحسبِ نسخةِ الخادم: PostgreSQL 18 (commit 086c84b23، ملاحظاتُ الإصدار
 * «Migration to Version 18») يرفعُ `23001` (`restrict_violation`) حيثُ كانَ 17 يرفعُ `23503`
 * (`foreign_key_violation`)؛ و`NO ACTION` باقٍ على `23503`. التوقّعُ دقيقٌ لكلِّ نسخة، لا «أيُّهما».
 */
async function restrictSqlstate(tx: Tx): Promise<"23001" | "23503"> {
  const [row] = await tx<{ v: number }[]>`select current_setting('server_version_num')::int as v`;
  return sqlstateForServerVersion(row?.v);
}

/**
 * لا افتراضَ صامتًا للنسخة: إن تعذّرت قراءةُ `server_version_num` أو جاءت قيمةً غيرَ صالحة
 * يفشلُ الاختبارُ بخطأٍ صريح، بدلَ أن يُحوَّلَ الغيابُ إلى توقّعِ PostgreSQL 17 (مراجعةُ #70).
 */
function sqlstateForServerVersion(v: unknown): "23001" | "23503" {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 100000) {
    throw new Error(
      `server_version_num غيرُ مقروء أو غيرُ صالح: ${String(v)} — لا يُفترَضُ إصدارُ الخادم`,
    );
  }
  return v >= 180000 ? "23001" : "23503";
}

/** الأحكامُ الثلاثةُ نفسُها بعدَ كلِّ مرحلة. */
async function expectRestrictHolds(tx: Tx, cities: { a: string; b: string }): Promise<void> {
  expect(await errorCodeOf(tx, () => tx`delete from cities where id = ${cities.a}`)).toBe(
    await restrictSqlstate(tx),
  );
  const kept = await tx<{ n: number }[]>`
    select count(*)::int as n from wasla_code_tombstones where code_hash = ${HASH_A} and city_id = ${cities.a}
  `;
  expect(kept[0]?.n).toBe(1);
  // عالميّةُ منعِ إعادةِ الاستخدام: التجزئةُ نفسُها في مدينةٍ أخرى مرفوضة.
  expect(
    await errorCodeOf(
      tx,
      () =>
        tx`insert into wasla_code_tombstones (code_hash, city_id) values (${HASH_A}, ${cities.b})`,
    ),
  ).toBe("23505");
  // وتجزئةٌ أخرى في المدينةِ الأخرى مقبولةٌ — الرفضُ للتكرارِ لا للمدينة.
  expect(
    await errorCodeOf(
      tx,
      () =>
        tx`insert into wasla_code_tombstones (code_hash, city_id) values (${HASH_B}, ${cities.b})`,
    ),
  ).toBeNull();
  await tx`delete from wasla_code_tombstones where code_hash = ${HASH_B}`;
  // قيدٌ أجنبيٌّ واحدٌ فقط، وهوَ `restrict`، و`RLS` باقٍ مفعّلًا.
  const fks = await foreignKeys(tx);
  expect(fks.map((f) => [f.conname, f.confdeltype])).toEqual([
    ["wasla_code_tombstones_city_id_fkey", "r"],
  ]);
  const rls = await tx<{ on: boolean }[]>`
    select relrowsecurity as on from pg_class where oid = 'public.wasla_code_tombstones'::regclass
  `;
  expect(rls[0]?.on).toBe(true);
}

// يعملُ دائمًا، بلا قاعدةِ بيانات: يثبتُ أنّ غيابَ النسخةِ فشلٌ صريحٌ لا افتراضُ PostgreSQL 17.
describe("رمزُ RESTRICT بحسبِ النسخة: لا افتراضَ صامتًا (مراجعةُ #70)", () => {
  it("17 ← 23503 و18 ← 23001", () => {
    expect(sqlstateForServerVersion(170006)).toBe("23503");
    expect(sqlstateForServerVersion(180007)).toBe("23001");
  });
  it("القيمةُ الغائبةُ أو غيرُ الصالحةِ ترمي خطأً", () => {
    for (const v of [undefined, null, 0, Number.NaN, "170006", 17.5, 99999]) {
      expect(() => sqlstateForServerVersion(v)).toThrow("server_version_num");
    }
  });
});

describeIf("شواهدُ الرموزِ ومدينتُها: الخطةُ B (WR-62)", () => {
  beforeAll(() => {
    sql = createSql({ connectionString: DATABASE_URL as string });
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("الضابطُ السلبيّ ثمَّ (أ) التبديلُ و(ب) المصادقةُ و(ج) التطبيقُ مرّتين", async () => {
    let reached = false;
    try {
      await sql.begin(async (tx) => {
        // الحالةُ قبلَ PR 2 كما أنشأتها هجرةُ المعرّفِ: قيدُ `cascade` بالاسمِ الافتراضيّ وحدَه.
        await tx.unsafe(
          "alter table wasla_code_tombstones drop constraint if exists wasla_code_tombstones_city_id_restrict_fkey",
        );
        await tx.unsafe(
          "alter table wasla_code_tombstones drop constraint if exists wasla_code_tombstones_city_id_fkey",
        );
        await tx.unsafe(
          "alter table wasla_code_tombstones add constraint wasla_code_tombstones_city_id_fkey foreign key (city_id) references cities(id) on delete cascade",
        );
        const cities = await seedCities(tx);

        // الضابطُ السلبيّ: الخطةُ الأولى (`restrict not valid` بجانبِ `cascade`) لا تحمي الشاهد.
        await tx
          .savepoint(async (sp) => {
            await sp.unsafe(
              "alter table wasla_code_tombstones add constraint wasla_code_tombstones_city_id_restrict_fkey foreign key (city_id) references cities(id) on delete restrict not valid",
            );
            await sp`delete from cities where id = ${cities.a}`;
            const left = await sp<{ n: number }[]>`
            select count(*)::int as n from wasla_code_tombstones where code_hash = ${HASH_A}
          `;
            expect(left[0]?.n).toBe(0);
            throw new Rollback();
          })
          .catch((error: unknown) => {
            if (!(error instanceof Rollback)) throw error;
          });

        // (أ) بعدَ ملفِّ التبديلِ الذرّيّ: `restrict` غيرُ مُصادَقٍ لكنّه نافذٌ على كلِّ حذفٍ جديد.
        await apply(tx, SWAP);
        expect((await foreignKeys(tx))[0]?.convalidated).toBe(false);
        await expectRestrictHolds(tx, cities);

        // (ب) بعدَ ملفِّ المصادقة.
        await apply(tx, VALIDATE);
        expect((await foreignKeys(tx))[0]?.convalidated).toBe(true);
        await expectRestrictHolds(tx, cities);

        // (ج) الملفّانِ مرّتين: لا خطأ، ولا قيدٌ مكرَّر، والأحكامُ نفسُها.
        for (let round = 0; round < 2; round++) {
          await apply(tx, SWAP);
          await apply(tx, VALIDATE);
        }
        expect((await foreignKeys(tx))[0]?.convalidated).toBe(true);
        await expectRestrictHolds(tx, cities);

        // بعدَ حذفِ الشاهدِ صراحةً تُحذَفُ المدينة — وهذا ما تفعلُه أسطرُ التنظيفِ في الاختبارات.
        await tx`delete from wasla_code_tombstones where city_id = ${cities.a}`;
        expect(
          await errorCodeOf(tx, () => tx`delete from cities where id = ${cities.a}`),
        ).toBeNull();
        reached = true;
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    expect(reached).toBe(true);

    // المعاملةُ أُلغيَت: القاعدةُ المشتركةُ كما طبّقَها المُطبِّقُ (قيدٌ واحدٌ `restrict` مُصادَق).
    const after = await sql<{ conname: string; confdeltype: string; convalidated: boolean }[]>`
      select conname, confdeltype::text as confdeltype, convalidated
        from pg_constraint
       where conrelid = 'public.wasla_code_tombstones'::regclass and contype = 'f'
    `;
    expect(after.map((f) => [f.conname, f.confdeltype, f.convalidated])).toEqual([
      ["wasla_code_tombstones_city_id_fkey", "r", true],
    ]);
    const leftovers = await sql<
      { n: number }[]
    >`select count(*)::int as n from cities where code in ('wr62a', 'wr62b')`;
    expect(leftovers[0]?.n).toBe(0);
  });
});
