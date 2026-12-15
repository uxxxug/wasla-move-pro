/**
 * الغرض: WR-88 — يُثبِتُ على PostgreSQL حقيقيٍّ ربطَ `cities` بمرجعِ جغرافيا CORE:
 *   المدنُ الخمسُ مربوطةٌ بدولتِها ومنطقتِها (ISO 3166-2:SA) بلا تغييرِ `id` ولا `code`،
 *   والقيدُ `cities_core_geography_link_check` يرفضُ ربطًا مشوَّهًا كما يرفضُه
 *   `linkShapeProblem` في الشيفرة، ومدينةٌ جديدةٌ بلا ربطٍ مقبولةٌ وتُبلَّغُ غيرَ مربوطة.
 * الحالة: منفّذ فعلياً — يُشغَّلُ في CI على قاعدةِ PostgreSQL، ويُتخطّى محليًّا
 *   بلا `TEST_DATABASE_URL` (مُسجَّلٌ في `scripts/lib/skip-registry.ts`).
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type CityCoreLink,
  coreLinkProblems,
  linkShapeProblem,
} from "../../packages/domain/geo/index.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

let sql: Sql;

beforeAll(() => {
  if (DATABASE_URL === undefined) return;
  sql = createSql({ connectionString: DATABASE_URL });
});

afterAll(async () => {
  if (DATABASE_URL !== undefined) await sql.end();
});

interface Row {
  id: string;
  city_id: string;
  code: string;
  core_country_code: string | null;
  core_region_code: string | null;
  core_city_code: string | null;
}

const asLink = (row: Row): CityCoreLink => ({
  code: row.code,
  coreCountryCode: row.core_country_code,
  coreRegionCode: row.core_region_code,
  coreCityCode: row.core_city_code,
});

/** يُدرِجُ مدينةً بربطٍ معيَّنٍ داخلَ معاملةٍ تُتراجَعُ دائمًا، ويُرجِعُ رمزَ خطأِ القاعدة. */
async function insertCode(link: Omit<CityCoreLink, "code">): Promise<string | null> {
  const code = `WR88-${crypto.randomUUID().slice(0, 8)}`;
  try {
    await sql.begin(async (tx) => {
      await tx`
        insert into cities (code, name_ar, name_en, core_country_code, core_region_code, core_city_code)
        values (${code}, 'مدينة اختبار', 'Test city', ${link.coreCountryCode}, ${link.coreRegionCode}, ${link.coreCityCode})`;
      throw new Error("rollback");
    });
  } catch (error) {
    const pgCode = (error as { code?: string }).code;
    if (pgCode !== undefined) return pgCode;
    if ((error as Error).message === "rollback") return null;
    throw error;
  }
  return null;
}

describeIf("WR-88 — ربطُ المدنِ بجغرافيا CORE على قاعدةٍ حقيقيّة", () => {
  it("المدنُ الخمسُ مربوطةٌ بدولتِها ومنطقتِها، والمعرّفُ لم يتغيّر", async () => {
    const rows = await sql<Row[]>`
      select id, city_id, code, core_country_code, core_region_code, core_city_code
        from cities where code in ('JED', 'MKK', 'TIF', 'RUH', 'MED') order by code`;
    expect(
      rows.map((r) => [r.code, r.core_country_code, r.core_region_code, r.core_city_code]),
    ).toEqual([
      ["JED", "SA", "SA-02", null],
      ["MED", "SA", "SA-03", null],
      ["MKK", "SA", "SA-02", null],
      ["RUH", "SA", "SA-01", null],
      ["TIF", "SA", "SA-02", null],
    ]);
    // `city_id` عمودٌ مولَّدٌ من `id`: الربطُ لم يُنشِئ مفتاحًا ثانيًا ولم يُبدِّل الأوّل.
    for (const row of rows) expect(row.city_id).toBe(row.id);
    for (const row of rows) expect(linkShapeProblem(asLink(row))).toBeNull();
  });

  it("القيدُ في القاعدةِ يرفضُ ما يرفضُه فحصُ الشكلِ في الشيفرة", async () => {
    const cases: Omit<CityCoreLink, "code">[] = [
      { coreCountryCode: "sa", coreRegionCode: null, coreCityCode: null },
      { coreCountryCode: null, coreRegionCode: "SA-01", coreCityCode: null },
      { coreCountryCode: "SA", coreRegionCode: "SA01", coreCityCode: null },
      { coreCountryCode: "SA", coreRegionCode: "AE-01", coreCityCode: null },
      { coreCountryCode: "SA", coreRegionCode: null, coreCityCode: "C1" },
      { coreCountryCode: "SA", coreRegionCode: "SA-01", coreCityCode: " " },
    ];
    for (const link of cases) {
      expect(linkShapeProblem({ code: "X", ...link })).not.toBeNull();
      expect(await insertCode(link)).toBe("23514");
    }
  });

  it("مدينةٌ جديدةٌ بلا ربطٍ مقبولةٌ في القاعدةِ وتُبلَّغُ غيرَ مربوطة", async () => {
    expect(
      await insertCode({ coreCountryCode: null, coreRegionCode: null, coreCityCode: null }),
    ).toBeNull();
    expect(
      await insertCode({ coreCountryCode: "SA", coreRegionCode: "SA-01", coreCityCode: null }),
    ).toBeNull();
    expect(
      coreLinkProblems(
        [{ code: "NEW", coreCountryCode: null, coreRegionCode: null, coreCityCode: null }],
        [],
      ),
    ).toEqual([{ code: "NEW", kind: "UNLINKED" }]);
  });
});
