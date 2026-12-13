/**
 * الغرض: WR-88 — فحصُ ربطِ مدنِ Move Pro بمناطقِ CORE (منطقٌ خالص).
 *   مناطقُ CORE في هذا الاختبارِ بشكلِ `core-v1` (`Region`) ورموزُها ISO 3166-2:SA
 *   الحقيقيّةُ الثلاثةُ التي تربطُ بها الهجرةُ المدنَ الخمس؛ المعرّفاتُ (`region_id`) وهميّة.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  type CityCoreLink,
  type CoreRegion,
  coreLinkProblems,
  linkShapeProblem,
} from "../../packages/domain/geo/index.ts";

const region = (code: string, status: CoreRegion["status"] = "active"): CoreRegion => ({
  region_id: `00000000-0000-4000-8000-0000000000${code.slice(-2)}`,
  country_code: code.slice(0, 2),
  code,
  name: code,
  status,
});
const CORE = [region("SA-01"), region("SA-02"), region("SA-03")];
const link = (
  code: string,
  country: string | null,
  regionCode: string | null,
  city: string | null = null,
): CityCoreLink => ({
  code,
  coreCountryCode: country,
  coreRegionCode: regionCode,
  coreCityCode: city,
});

describe("WR-88 — ربطُ المدنِ بجغرافيا CORE", () => {
  it("المدنُ الخمسُ كما تبذرُها الهجرةُ مربوطةٌ بلا مشكلة", () => {
    const seeded = [
      link("JED", "SA", "SA-02"),
      link("MKK", "SA", "SA-02"),
      link("TIF", "SA", "SA-02"),
      link("RUH", "SA", "SA-01"),
      link("MED", "SA", "SA-03"),
    ];
    expect(coreLinkProblems(seeded, CORE)).toEqual([]);
  });

  it("مدينةٌ بلا منطقةٍ تُبلَّغُ غيرَ مربوطة", () => {
    expect(coreLinkProblems([link("TST", null, null)], CORE)).toEqual([
      { code: "TST", kind: "UNLINKED" },
    ]);
  });

  it("منطقةٌ لم يُرجِعها CORE لا تُفترَضُ موجودة", () => {
    expect(coreLinkProblems([link("X", "SA", "SA-14")], CORE)).toEqual([
      { code: "X", kind: "REGION_UNKNOWN_TO_CORE", region: "SA-14" },
    ]);
  });

  it("منطقةٌ معطَّلةٌ في CORE تُبلَّغ", () => {
    expect(coreLinkProblems([link("X", "SA", "SA-01")], [region("SA-01", "inactive")])).toEqual([
      { code: "X", kind: "REGION_INACTIVE_IN_CORE", region: "SA-01" },
    ]);
  });

  const malformed: [string, CityCoreLink, RegExp][] = [
    ["دولةٌ ليست ISO", link("X", "sa", null), /alpha-2/],
    ["منطقةٌ بلا دولة", link("X", null, "SA-01"), /needs core_country_code/],
    ["منطقةٌ ليست ISO 3166-2", link("X", "SA", "SA01"), /ISO 3166-2/],
    ["منطقةٌ في دولةٍ أخرى", link("X", "SA", "AE-01"), /another country/],
    ["رمزُ مدينةٍ بلا منطقة", link("X", "SA", null, "C1"), /needs core_region_code/],
    ["رمزُ مدينةٍ فارغ", link("X", "SA", "SA-01", " "), /blank/],
  ];
  for (const [what, value, message] of malformed) {
    it(`يرفضُ ${what}`, () => {
      expect(linkShapeProblem(value)).toMatch(message);
      expect(coreLinkProblems([value], CORE)[0]?.kind).toBe("MALFORMED");
    });
  }
});
