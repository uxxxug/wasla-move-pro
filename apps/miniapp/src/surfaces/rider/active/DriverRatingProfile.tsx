/**
 * الغرض: `WR-54` (ADR 0316) — تقييمُ السائقِ كما يراه الراكب: نسبةُ رضا الركّابِ بالمئة، ثمّ
 *   تفصيلُها بحسبِ الموضوع بمؤشّرٍ أفقيّ. السلوكُ والقيادةُ وحدَهما يأخذانِ لونَ الخطر (أصفرُ
 *   تحتَ 40%، أحمرُ تحتَ 20%)؛ والسيارةُ والخدمةُ محايدتان مهما انخفضتا.
 * الحالة: منفّذ فعلياً — `WR-54`.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/active
 */

import {
  type DriverRatingProfile as Profile,
  percentFromStars,
  type RatingTone,
  readDriverRatingProfile,
} from "../../../../../../packages/domain/transport/driver-rating-profile.ts";

export interface DriverRatingProfileProps {
  readonly t: (key: string) => string;
  readonly ratingAverage: number | null;
  readonly ratingCount: number;
  readonly profile: unknown;
}

/** ما يُعرَضُ — مشتقٌّ نقيٌّ يُختبَرُ بلا رسم. */
export interface DriverRatingSummary {
  readonly percent: number | null;
  readonly count: number;
  readonly average: number | null;
  readonly profile: Profile | null;
}

export function driverRatingSummary(
  ratingAverage: number | null,
  ratingCount: number,
  wire: unknown,
): DriverRatingSummary {
  const profile = readDriverRatingProfile(wire);
  const count = profile !== null && profile.count > 0 ? profile.count : Math.max(0, ratingCount);
  const percent =
    profile?.percent ??
    (ratingAverage !== null && ratingCount > 0 ? percentFromStars(ratingAverage) : null);
  return { percent, count, average: ratingCount > 0 ? ratingAverage : null, profile };
}

/**
 * الأصنافُ حرفيّةٌ في جدولٍ (القاعدة ٣ من حاجزِ تغطيةِ الأصناف): لا يُركَّبُ اسمٌ
 * من دلالةٍ وقتَ التشغيل، فكلُّ ما يُصدَرُ مقروءٌ ساكناً.
 */
const TONE_CLASSES: Readonly<
  Record<
    RatingTone,
    { percent: { modifier: string }; cat: { modifier: string }; note: { modifier: string } }
  >
> = {
  ok: {
    percent: { modifier: "drp__percent--ok" },
    cat: { modifier: "drp__cat--ok" },
    note: { modifier: "" },
  },
  warn: {
    percent: { modifier: "drp__percent--warn" },
    cat: { modifier: "drp__cat--warn" },
    note: { modifier: "drp__note--warn" },
  },
  danger: {
    percent: { modifier: "drp__percent--danger" },
    cat: { modifier: "drp__cat--danger" },
    note: { modifier: "drp__note--danger" },
  },
  neutral: {
    percent: { modifier: "drp__percent--neutral" },
    cat: { modifier: "drp__cat--neutral" },
    note: { modifier: "" },
  },
};

export function DriverRatingProfile({
  t,
  ratingAverage,
  ratingCount,
  profile: wire,
}: DriverRatingProfileProps) {
  const summary = driverRatingSummary(ratingAverage, ratingCount, wire);
  if (summary.percent === null) {
    return <p className="ar__driver-rating">{t("rider.active.driver.ratingNone")}</p>;
  }
  const tone = summary.profile?.worstTone ?? "neutral";
  const look = TONE_CLASSES[tone];
  const categories = summary.profile?.categories ?? [];
  return (
    <div className="drp ar__driver-rating">
      <p className="drp__overall">
        <span className={`drp__percent ${look.percent.modifier}`}>
          {t("rider.active.driver.percent").replace("{percent}", String(summary.percent))}
        </span>
        <span className="drp__caption">
          {(summary.average === null
            ? t("rider.active.driver.satisfactionCount")
            : t("rider.active.driver.satisfaction").replace("{average}", summary.average.toFixed(1))
          ).replace("{count}", String(summary.count))}
        </span>
      </p>
      {categories.length === 0 ? null : (
        <ul className="drp__cats" aria-label={t("rider.active.driver.breakdown")}>
          {categories.map((c) => {
            const row = TONE_CLASSES[c.tone].cat;
            return (
              <li key={c.tag} className={`drp__cat ${row.modifier}`}>
                <span className="drp__cat-name">{t(`rider.active.driver.cat.${c.tag}`)}</span>
                <span className="drp__meter" aria-hidden="true">
                  <span
                    className="drp__meter-fill"
                    style={{ inlineSize: `${String(c.percent)}%` }}
                  />
                </span>
                <span className="drp__cat-value">
                  {t("rider.active.driver.percent").replace("{percent}", String(c.percent))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {tone === "warn" || tone === "danger" ? (
        <p className={`drp__note ${look.note.modifier}`} role="note">
          {t(
            tone === "danger"
              ? "rider.active.driver.safetyDanger"
              : "rider.active.driver.safetyWarn",
          )}
        </p>
      ) : null}
    </div>
  );
}
