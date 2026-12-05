/**
 * الغرض: `WR-54` (ADR 0316) — نسبةُ رضا الركّابِ عن السائقِ بالمئة، ودلالةُ كلِّ موضوعٍ لوناً.
 *   القاعدةُ (`driver_rating_profile`) تُعطي أعداداً، وهذا الملفُّ يقرّرُ معناها:
 *     ــ السلوكُ والقيادة (`politeness` · `driving_safety`): أصفرُ تحتَ 40%، وأحمرُ تحتَ 20%.
 *     ــ السيارة (`cleanliness` · `vehicle_condition`) والخدمة (`route_adherence` · `punctuality`):
 *        لا لونَ خطرٍ أبداً — مكيّفٌ خربانٌ ليسَ خطراً من السائقِ على الراكب.
 *     ــ ولا حكمَ على أقلَّ من ثلاثةِ تقييماتٍ في الموضوع: تقييمٌ واحدٌ غاضبٌ لا يصبغُ سائقاً.
 * الحالة: منفّذ فعلياً — `WR-54`.
 * ينتمي إلى: packages/domain/transport
 */

import { isRatingTag, type RatingTag } from "./ride-summary.ts";

export type RatingCategory = "conduct" | "driving" | "vehicle" | "service";
export type RatingTone = "ok" | "warn" | "danger" | "neutral";

/** الموضوعُ الذي يقعُ عليه كلُّ وسم. */
export const RATING_TAG_CATEGORY: Readonly<Record<RatingTag, RatingCategory>> = {
  politeness: "conduct",
  driving_safety: "driving",
  cleanliness: "vehicle",
  vehicle_condition: "vehicle",
  route_adherence: "service",
  punctuality: "service",
};

/** الموضوعاتُ التي تحملُ لونَ الخطر — سلوكُ السائقِ وقيادتُه وحدَهما. */
export const SAFETY_CATEGORIES: ReadonlySet<RatingCategory> = new Set(["conduct", "driving"]);

export const WARN_BELOW_PERCENT = 40;
export const DANGER_BELOW_PERCENT = 20;
/** أقلُّ عددٍ يُحكَمُ عليه لوناً. */
export const MIN_TONE_SAMPLE = 3;

export interface RatingCategoryScore {
  readonly tag: RatingTag;
  readonly category: RatingCategory;
  readonly count: number;
  readonly percent: number;
  readonly tone: RatingTone;
}

export interface DriverRatingProfile {
  readonly count: number;
  /** `null` = لا تقييمَ بعد. */
  readonly percent: number | null;
  readonly categories: readonly RatingCategoryScore[];
  /** أسوأُ دلالةٍ في موضوعاتِ السلامة — لشارةِ البطاقة. */
  readonly worstTone: RatingTone;
}

/** نسبةٌ من متوسّطِ نجوم: خمسٌ 100%، وواحدةٌ 0% — كما في القاعدة. */
export function percentFromStars(average: number): number {
  const clamped = Math.min(5, Math.max(1, average));
  return Math.round(((clamped - 1) / 4) * 100);
}

export function toneFor(category: RatingCategory, percent: number, count: number): RatingTone {
  if (!SAFETY_CATEGORIES.has(category)) return "neutral";
  if (count < MIN_TONE_SAMPLE) return "neutral";
  if (percent < DANGER_BELOW_PERCENT) return "danger";
  if (percent < WARN_BELOW_PERCENT) return "warn";
  return "ok";
}

const TONE_RANK: Readonly<Record<RatingTone, number>> = { neutral: 0, ok: 1, warn: 2, danger: 3 };

function readInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

/** يقرأُ كتلةَ `rating_profile` من السلك — `null` لكلِّ شكلٍ غريب. */
export function readDriverRatingProfile(value: unknown): DriverRatingProfile | null {
  if (value === null || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const count = readInt(raw.count);
  if (count === null || count < 0) return null;
  const percentRaw = readInt(raw.percent);
  const percent = percentRaw === null ? null : Math.min(100, Math.max(0, percentRaw));
  const categories: RatingCategoryScore[] = [];
  if (Array.isArray(raw.categories)) {
    for (const entry of raw.categories) {
      if (entry === null || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      if (!isRatingTag(e.tag)) continue;
      const n = readInt(e.count);
      const p = readInt(e.percent);
      if (n === null || n <= 0 || p === null) continue;
      const category = RATING_TAG_CATEGORY[e.tag];
      const bounded = Math.min(100, Math.max(0, p));
      categories.push({
        tag: e.tag,
        category,
        count: n,
        percent: bounded,
        tone: toneFor(category, bounded, n),
      });
    }
  }
  // السلامةُ أوّلاً ثمّ الأكثرُ ذكراً — ما يهمُّ الراكبَ قبلَ ما يُستحسَن.
  categories.sort((a, b) => {
    const sa = SAFETY_CATEGORIES.has(a.category) ? 0 : 1;
    const sb = SAFETY_CATEGORIES.has(b.category) ? 0 : 1;
    return sa - sb || b.count - a.count || a.tag.localeCompare(b.tag);
  });
  let worstTone: RatingTone = "neutral";
  for (const c of categories) if (TONE_RANK[c.tone] > TONE_RANK[worstTone]) worstTone = c.tone;
  return { count, percent: count === 0 ? null : percent, categories, worstTone };
}
