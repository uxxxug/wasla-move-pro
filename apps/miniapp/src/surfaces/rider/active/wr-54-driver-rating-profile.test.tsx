/** `WR-54` (ADR 0316) — نسبةُ رضا الركّابِ عن السائق، ولونُ الخطرِ للسلوكِ والقيادةِ وحدَهما. */

import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  percentFromStars,
  readDriverRatingProfile,
  toneFor,
} from "../../../../../../packages/domain/transport/driver-rating-profile.ts";
import ar from "../../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../../packages/shared/i18n/miniapp/ur.json";
import { DriverRatingProfile, driverRatingSummary } from "./DriverRatingProfile.tsx";

const dict = ar as Record<string, string>;
const t = (key: string) => dict[key] ?? key;

describe("WR-54 — النسبةُ والدلالة", () => {
  it("خمسُ نجومٍ 100% ونجمةٌ 0% — كما في القاعدة", () => {
    expect(percentFromStars(5)).toBe(100);
    expect(percentFromStars(1)).toBe(0);
    expect(percentFromStars(4)).toBe(75);
    expect(percentFromStars(9)).toBe(100);
  });

  it("السلوكُ والقيادة: أصفرُ تحتَ 40%، وأحمرُ تحتَ 20%", () => {
    expect(toneFor("conduct", 39, 5)).toBe("warn");
    expect(toneFor("conduct", 40, 5)).toBe("ok");
    expect(toneFor("driving", 19, 5)).toBe("danger");
    expect(toneFor("driving", 20, 5)).toBe("warn");
  });

  it("السيارةُ والخدمةُ لا تأخذانِ لونَ خطرٍ مهما انخفضتا", () => {
    expect(toneFor("vehicle", 0, 50)).toBe("neutral");
    expect(toneFor("service", 5, 50)).toBe("neutral");
  });

  it("لا حكمَ على أقلَّ من ثلاثةِ تقييمات", () => {
    expect(toneFor("conduct", 0, 2)).toBe("neutral");
    expect(toneFor("conduct", 0, 3)).toBe("danger");
  });

  it("قراءةُ السلك: الوسمُ المجهولُ يُسقَط، والسلامةُ أوّلاً، وأسوأُ دلالةٍ للشارة", () => {
    const p = readDriverRatingProfile({
      count: 12,
      percent: 70,
      categories: [
        { tag: "vehicle_condition", count: 6, percent: 5 },
        { tag: "politeness", count: 4, percent: 15 },
        { tag: "driving_safety", count: 5, percent: 35 },
        { tag: "friendly", count: 9, percent: 100 },
      ],
    });
    expect(p?.categories.map((c) => c.tag)).toEqual([
      "driving_safety",
      "politeness",
      "vehicle_condition",
    ]);
    expect(p?.worstTone).toBe("danger");
    expect(p?.categories.find((c) => c.tag === "vehicle_condition")?.tone).toBe("neutral");
    expect(readDriverRatingProfile(null)).toBeNull();
    expect(readDriverRatingProfile({ count: "x" })).toBeNull();
  });

  it("خادمٌ أقدمُ بلا ملف: النسبةُ من المتوسّط", () => {
    expect(driverRatingSummary(4.6, 10, undefined).percent).toBe(90);
    expect(driverRatingSummary(null, 0, undefined).percent).toBeNull();
  });
});

describe("WR-54 — العرض", () => {
  it("سائقٌ سيّئُ السلوك: نسبةٌ حمراءُ وتحذيرٌ صريح", () => {
    const html = renderToStaticMarkup(
      <DriverRatingProfile
        t={t}
        ratingAverage={2.1}
        ratingCount={8}
        profile={{
          count: 8,
          percent: 28,
          categories: [{ tag: "politeness", count: 5, percent: 10 }],
        }}
      />,
    );
    expect(html).toContain("drp__percent--danger");
    expect(html).toContain("28%");
    expect(html).toContain("drp__cat--danger");
    expect(html).toContain(dict["rider.active.driver.safetyDanger"] ?? "∅");
  });

  it("مكيّفٌ خربانٌ وحدَه: لا لونَ خطرٍ ولا تحذير", () => {
    const html = renderToStaticMarkup(
      <DriverRatingProfile
        t={t}
        ratingAverage={3}
        ratingCount={6}
        profile={{
          count: 6,
          percent: 50,
          categories: [{ tag: "vehicle_condition", count: 6, percent: 0 }],
        }}
      />,
    );
    expect(html).toContain("drp__percent--neutral");
    expect(html).toContain("drp__cat--neutral");
    expect(html).not.toContain("drp__note");
  });

  it("بلا تقييمٍ: النصُّ الصريحُ لا صفرٌ ولا خمسة", () => {
    const html = renderToStaticMarkup(
      <DriverRatingProfile t={t} ratingAverage={null} ratingCount={0} profile={null} />,
    );
    expect(html).toContain(dict["rider.active.driver.ratingNone"] ?? "∅");
  });

  it("كلُّ موضوعٍ له اسمٌ باللغاتِ الثلاث", () => {
    for (const d of [ar, en, ur] as Record<string, string>[]) {
      for (const tag of [
        "politeness",
        "driving_safety",
        "cleanliness",
        "vehicle_condition",
        "route_adherence",
        "punctuality",
      ]) {
        expect(d[`rider.active.driver.cat.${tag}`]).toBeTruthy();
      }
      expect(d["rider.summary.tag.vehicle_condition"]).toBeTruthy();
      expect(d["rider.summary.tags.hintLiked"]).toContain("{max}");
      expect(d["rider.summary.tags.hintDisliked"]).toContain("{max}");
    }
  });
});
