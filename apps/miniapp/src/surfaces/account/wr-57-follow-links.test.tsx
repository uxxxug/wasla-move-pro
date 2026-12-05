/**
 * الغرض: `WR-57` (ADR 0319) — «تابِع وَصْلَة» في «حسابي»: الزرّانِ يُرسَمانِ بنصوصِهما ورمزَيهما،
 *   والضغطُ يُسلِّمُ الشبكةَ الصحيحة، والمفاتيحُ في اللغاتِ الثلاث، والجذرانِ يُمرِّرانِ الفاتحَ.
 * الحالة: اختبار وحدة.
 * ينتمي إلى: apps/miniapp/src/surfaces/account
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json";
import { SOCIAL_NETWORKS } from "../../../../../packages/shared/social-links/index.ts";
import { FollowLinks } from "./FollowLinks.tsx";

const labels = { facebook: "تابِعنا على فيسبوك", instagram: "تابِعنا على إنستغرام" };

describe("WR-57 — FollowLinks", () => {
  it("يرسمُ زرّاً لكلِّ شبكةٍ بنصِّه داخلَ قائمةٍ موسومة", () => {
    const html = renderToStaticMarkup(
      <FollowLinks label="تابِع وَصْلَة" labels={labels} onOpen={() => undefined} />,
    );
    expect(html).toContain('aria-label="تابِع وَصْلَة"');
    expect(html).toContain('data-follow="facebook"');
    expect(html).toContain('data-follow="instagram"');
    expect(html).toContain(labels.facebook);
    expect(html).toContain(labels.instagram);
    expect(html.match(/class="ac__link"/g)).toHaveLength(SOCIAL_NETWORKS.length);
  });

  it("الضغطُ يُسلِّمُ الشبكةَ نفسَها", () => {
    const opened: string[] = [];
    const tree = FollowLinks({ label: "x", labels, onOpen: (n) => opened.push(n) });
    const buttons = (tree.props as { children: { props: { onClick: () => void } }[] }).children;
    for (const button of buttons) button.props.onClick();
    expect(opened).toEqual(["facebook", "instagram"]);
  });

  it("المفاتيحُ موجودةٌ وغيرُ فارغةٍ للراكبِ والسائقِ في اللغاتِ الثلاث", () => {
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      for (const role of ["rider", "driver"]) {
        for (const key of ["label", "facebook", "instagram"]) {
          expect(dict[`${role}.account.follow.${key}`]?.trim().length ?? 0).toBeGreaterThan(0);
        }
      }
    }
  });

  it("الجذرانِ يُمرِّرانِ فاتحَ الروابطِ إلى «حسابي»", () => {
    for (const root of ["../rider/RiderRoot.tsx", "../driver/DriverRoot.tsx"]) {
      const source = readFileSync(new URL(root, import.meta.url), "utf8");
      expect(source).toContain("onOpenSocial={openSocial}");
    }
  });
});
