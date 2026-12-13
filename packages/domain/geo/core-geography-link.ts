/**
 * الغرض: WR-88 — التحقّقُ من ربطِ مدينةِ Move Pro بمرجعِ الجغرافيا في CORE.
 *   CORE مصدرُ الحقيقةِ للدولِ والمناطقِ والمدن؛ وجدولُ `cities` هنا يحملُ رموزَ CORE
 *   المستقرّةَ (`core_country_code`، `core_region_code`، `core_city_code`) ولا يحملُ
 *   سجلًّا وطنيًّا. هذه الدالّةُ تقارنُ الربطَ المخزَّنَ بقائمةِ المناطقِ كما يُرجِعُها
 *   `GET /v1/geography/countries/{country_code}/regions` في `core-v1` (المخطّطُ `Region`).
 * الحالة: منفّذ فعلياً — منطقٌ خالصٌ بلا شبكة؛ النداءُ نفسُه على CORE لم يُوصَل بعد.
 * ينتمي إلى: domain/geo
 * يُتوقع أن يستخدمه لاحقاً: فحصُ تشغيلٍ يقرأُ مناطقَ CORE ويُبلِغُ عن مدينةٍ مربوطةٍ بمنطقةٍ
 *   غيرِ موجودةٍ أو معطَّلة، وتفعيلُ المدنِ (`activate-launch-cities.ts`).
 * ملاحظات مستقبلية: `core_city_code` يُتحقَّقُ منه حينَ ينشرُ CORE `city_code` (قرارُ مالك).
 *   لا تُضافُ هنا قائمةُ مناطقَ أو مدنٍ مكتوبةٌ باليد: ذلك سجلٌّ وطنيٌّ ثانٍ.
 */

/** ربطُ مدينةٍ واحدةٍ كما يُخزَّنُ في `cities`. */
export interface CityCoreLink {
  readonly code: string;
  readonly coreCountryCode: string | null;
  readonly coreRegionCode: string | null;
  readonly coreCityCode: string | null;
}

/** منطقةٌ كما يُرجِعُها `core-v1` (`components.schemas.Region`). */
export interface CoreRegion {
  readonly region_id: string;
  readonly country_code: string;
  readonly code: string;
  readonly name: string;
  readonly status: "active" | "inactive";
}

export type CoreLinkProblem =
  | { readonly code: string; readonly kind: "UNLINKED" }
  | { readonly code: string; readonly kind: "MALFORMED"; readonly detail: string }
  | { readonly code: string; readonly kind: "REGION_UNKNOWN_TO_CORE"; readonly region: string }
  | { readonly code: string; readonly kind: "REGION_INACTIVE_IN_CORE"; readonly region: string };

const COUNTRY = /^[A-Z]{2}$/;
const REGION = /^[A-Z]{2}-[0-9A-Z]{1,3}$/;

/** شكلُ الربطِ وحدَه — نفسُ قيدِ `cities_core_geography_link_check` في القاعدة. */
export function linkShapeProblem(link: CityCoreLink): string | null {
  const { coreCountryCode: country, coreRegionCode: region, coreCityCode: city } = link;
  if (country !== null && !COUNTRY.test(country))
    return "core_country_code is not ISO 3166-1 alpha-2";
  if (region !== null) {
    if (country === null) return "core_region_code needs core_country_code";
    if (!REGION.test(region)) return "core_region_code is not ISO 3166-2";
    if (region.slice(0, 2) !== country) return "core_region_code is in another country";
  }
  if (city !== null) {
    if (region === null) return "core_city_code needs core_region_code";
    if (city.trim().length === 0) return "core_city_code is blank";
  }
  return null;
}

/**
 * يقارنُ ربطَ المدنِ بمناطقِ CORE لدولةٍ واحدة. المدينةُ بلا ربطِ منطقةٍ `UNLINKED`
 * (ليست خطأً في القاعدة، لكنّها ليست مربوطةً بمصدرِ الحقيقة). ولا يُفترَضُ وجودُ منطقةٍ
 * لم يُرجِعها CORE.
 */
export function coreLinkProblems(
  cities: readonly CityCoreLink[],
  coreRegions: readonly CoreRegion[],
): CoreLinkProblem[] {
  const regions = new Map(coreRegions.map((region) => [region.code, region]));
  const problems: CoreLinkProblem[] = [];
  for (const city of cities) {
    const shape = linkShapeProblem(city);
    if (shape !== null) {
      problems.push({ code: city.code, kind: "MALFORMED", detail: shape });
      continue;
    }
    if (city.coreRegionCode === null) {
      problems.push({ code: city.code, kind: "UNLINKED" });
      continue;
    }
    const region = regions.get(city.coreRegionCode);
    if (region === undefined || region.country_code !== city.coreCountryCode) {
      problems.push({
        code: city.code,
        kind: "REGION_UNKNOWN_TO_CORE",
        region: city.coreRegionCode,
      });
    } else if (region.status !== "active") {
      problems.push({
        code: city.code,
        kind: "REGION_INACTIVE_IN_CORE",
        region: city.coreRegionCode,
      });
    }
  }
  return problems;
}
