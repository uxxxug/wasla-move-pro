/**
 * الغرض: حرّاسُ الدفعةِ الثانيةِ من `WR-77` — العيوبُ الأربعةُ الباقيةُ من PR #816 ونصُّ الراكبِ المعتمد:
 *   (1) «لا مدينةَ مفعّلة» بعلامةٍ وفعلٍ صادق، (2) زرُّ إغلاقِ الإرشادِ بهدفِ لمسٍ 44px،
 *   (3) نقاطُ الإشعارِ قائمةٌ بإزاحةٍ معلّقةٍ بلا تغييرِ كلمة، (4) مدى البطاقةِ بالأرديّةِ بساعتَين معزولتَين،
 *   (5) نصُّ «اطلب من دائرتي أولًا» المعتمد (2026-12-03) بمهلةِ الخادمِ نفسِها.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces
 *
 * اعتمادٌ معلَن: (5) يصفُ جولةَ الدائرةِ كما صارت بعدَ `WR-76` (ADR 0338 · PR #815 — التسليمُ المبكّرُ عندَ رفضِ
 * الجميع)، فيقرأُ تنفيذَه (`RELEASE_CIRCLE_PRIORITY_SQL`). ولذلك يُبنى هذا الفرعُ على فرعِ #815، ولا يُدمَجُ قبلَه.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { CIRCLE_PRIORITY_WINDOW_SECONDS } from "../../../../packages/application/network/circle-first.ts";
import { RELEASE_CIRCLE_PRIORITY_SQL } from "../../../../packages/infrastructure/dispatch/dispatch-adapters.ts";
import {
  MINIAPP_LANGUAGES,
  miniAppDictionary,
} from "../../../../packages/shared/i18n/miniapp/index.ts";
import { windowText } from "./direct/DirectThreadCards.tsx";
import { NoCities } from "./onboarding/OnboardingRoot.tsx";
import { circleFirstHint } from "./rider/quote/CircleFirstOption.tsx";
import { NoticeText } from "./rider/welcome/WelcomeScreen.tsx";

const CSS = readFileSync(resolve(import.meta.dir, "../styles/global.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function rules(selector: string): string {
  let out = "";
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = (m[1] as string).split(",").map((s) => s.trim());
    if (list.includes(selector)) out += m[2] as string;
  }
  return out;
}

const dict = (language: (typeof MINIAPP_LANGUAGES)[number]) =>
  miniAppDictionary(language) as Record<string, string>;

describe("WR-77 (1): «لا مدينةَ مفعّلة»", () => {
  for (const language of MINIAPP_LANGUAGES) {
    it(`علامةٌ زخرفيّةٌ ونصٌّ وزرُّ عودةٍ إلى المحادثة · ${language}`, () => {
      for (const titleKey of ["onboarding.title", "onboarding.driver.title"] as const) {
        const html = renderToStaticMarkup(<NoCities language={language} titleKey={titleKey} />);
        expect(html).toContain(
          '<span aria-hidden="true" class="ob__empty-mark"><svg aria-hidden="true"',
        );
        expect(html).toContain(dict(language)["onboarding.no_cities"] as string);
        expect(html).toContain(dict(language)[titleKey] as string);
        expect(html).toMatch(/<button type="button" class="ob__submit">[^<]+<\/button>/);
        expect(html).toContain(dict(language)["onboarding.no_cities_close"] as string);
      }
    });
  }

  it("لا «أبلغني» ولا وعدَ بكيانٍ غيرِ موجود: زرٌّ واحدٌ فقط", () => {
    const html = renderToStaticMarkup(<NoCities language="ar" titleKey="onboarding.title" />);
    expect(html.match(/<button/g)?.length).toBe(1);
  });

  it("الشاشتان (الراكبُ والسائق) ترسمانِها، لا سطرًا عاريًا", () => {
    const source = readFileSync(resolve(import.meta.dir, "onboarding/OnboardingRoot.tsx"), "utf8");
    expect(
      source.match(/<NoCities language=\{language\} titleKey="onboarding\.(driver\.)?title" \/>/g)
        ?.length,
    ).toBe(2);
    expect(source).not.toMatch(
      /<p className="ob__lead">\{t\("onboarding\.no_cities"\)\}<\/p>\s*<\/section>/,
    );
    expect(rules(".ob__empty-mark")).toMatch(/border-radius:\s*999px/);
  });
});

describe("WR-77 (2): زرُّ إغلاقِ الإرشاد", () => {
  it("هدفُ لمسٍ 44px في البعدَين (كانَ 32px)", () => {
    const body = rules(".guide__dismiss");
    expect(body).toMatch(/min-inline-size:\s*44px/);
    expect(body).toMatch(/min-block-size:\s*44px/);
    expect(body).not.toMatch(/min-(inline|block)-size:\s*32px/);
  });
});

describe("WR-77 (3): نقاطُ الإشعارِ قائمةٌ بإزاحةٍ معلّقة", () => {
  const keys = [
    "consent.rider_privacy_notice.2026-11-03.text",
    "consent.rider_privacy_notice.2026-11-04.text",
  ];

  for (const language of MINIAPP_LANGUAGES) {
    it(`كلُّ كلمةٍ من النصِّ المعتمدِ تُرسَم، و«•» وحدَها تصيرُ علامةَ قائمة · ${language}`, () => {
      for (const key of keys) {
        const text = dict(language)[key] as string;
        expect(text).toBeTruthy();
        const html = renderToStaticMarkup(<NoticeText text={text} />);
        const plain = html
          .replace(/<[^>]+>/g, "\n")
          .replace(/&quot;/g, '"')
          .replace(/&#x27;/g, "'")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">");
        const words = (s: string) => s.replace(/•/g, " ").split(/\s+/).filter(Boolean);
        expect(words(plain)).toEqual(words(text));
        const bullets = text.split("\n").filter((l) => /^\s*•/.test(l)).length;
        expect(html.match(/<li>/g)?.length ?? 0).toBe(bullets);
        if (bullets > 0) expect(html).toContain('<ul class="wc__notice-list">');
        expect(html).not.toContain("<li>•");
        expect(html.startsWith('<div class="wc__notice-body">')).toBe(true);
      }
    });
  }

  it("القائمةُ بإزاحةٍ وعلامةٍ أصليّة (السطرُ الثاني تحتَ النصِّ لا تحتَ النقطة)", () => {
    const list = rules(".wc__notice-list");
    expect(list).toMatch(/padding-inline-start:\s*1\.25rem/);
    expect(list).toMatch(/list-style:\s*disc/);
  });

  it("سطرٌ بلا نقاطٍ يبقى فقرةً، ولا سطرَ فارغًا يُرسَم", () => {
    const html = renderToStaticMarkup(<NoticeText text={"عنوان\n\nسطرٌ عاديّ"} />);
    expect(html).toBe(
      '<div class="wc__notice-body"><p class="wc__notice-line">عنوان</p><p class="wc__notice-line">سطرٌ عاديّ</p></div>',
    );
  });
});

describe("WR-77 (4): مدى البطاقةِ بساعتَين معزولتَين", () => {
  it("الأرديّة: «6:57 AM» وحدةٌ معزولةٌ لا «AM 6:57»", () => {
    const template = dict("ur")["driver.clients.cards.window"] as string;
    const html = renderToStaticMarkup(<p>{windowText(template, "6:57 AM", "7:27 AM")}</p>);
    expect(html).toBe("<p><bdi>6:57 AM</bdi> سے <bdi>7:27 AM</bdi> تک</p>");
  });

  it("العربيّةُ والإنجليزيّةُ بالقالبِ نفسِه، ولا عنصرَ نائبٍ يبقى", () => {
    for (const language of MINIAPP_LANGUAGES) {
      for (const key of ["driver.clients.cards.window", "rider.favorites.cards.window"]) {
        const template = dict(language)[key] as string;
        const html = renderToStaticMarkup(<p>{windowText(template, "S", "E")}</p>);
        expect(html).toContain("<bdi>S</bdi>");
        expect(html).toContain("<bdi>E</bdi>");
        expect(html).not.toMatch(/\{start\}|\{end\}/);
      }
    }
  });

  it("البطاقةُ ترسمُ المدى عبرَ `windowText` لا باستبدالٍ نصّيّ", () => {
    const source = readFileSync(resolve(import.meta.dir, "direct/DirectThreadCards.tsx"), "utf8");
    expect(source).toContain("windowText(\n                  labels.window,");
    expect(source).not.toContain('.replace("{start}"');
  });
});

describe("WR-77 (5): نصُّ «اطلب من دائرتي أولًا» المعتمد", () => {
  const availability = { circles: 2, available: 3, windowSeconds: CIRCLE_PRIORITY_WINDOW_SECONDS };

  it("العربيّةُ حرفيًّا بنصِّ المالك، والمهلةُ من الخادمِ لا ثابتٌ في النصّ", () => {
    expect(CIRCLE_PRIORITY_WINDOW_SECONDS).toBe(20);
    expect(circleFirstHint("ar", availability)).toBe(
      "3 من سائقي دوائرك متاحون الآن. نبحث في دائرتك أولًا لمدة 20 ثانية، ثم نوسّع البحث للجميع.",
    );
    for (const language of MINIAPP_LANGUAGES) {
      const template = dict(language)["rider.quote.circleFirst.available"] as string;
      expect(template).toContain("{seconds}");
      expect(template).toContain("{count}");
      expect(template).not.toMatch(/\b20\b/);
    }
  });

  it("الإنجليزيّةُ والأرديّةُ بالمعنى نفسِه: الدائرةُ أوّلًا ثمَّ توسيعُ البحثِ للجميع", () => {
    expect(circleFirstHint("en", availability)).toBe(
      "3 drivers from your circles are available now. We search your circle first for 20 seconds, then widen the search to everyone.",
    );
    expect(circleFirstHint("ur", availability)).toBe(
      "آپ کے حلقوں کے 3 ڈرائیور ابھی دستیاب ہیں۔ ہم پہلے 20 سیکنڈ آپ کے حلقے میں تلاش کرتے ہیں، پھر تلاش سب تک بڑھا دیتے ہیں۔",
    );
  });

  it("النصُّ القديمُ «… ثم على الجميع تلقائيًا» لم يبقَ في أيِّ لغة", () => {
    expect(dict("ar")["rider.quote.circleFirst.available"]).not.toContain("ثم على الجميع");
    expect(dict("en")["rider.quote.circleFirst.available"]).not.toContain("then to everyone");
    expect(dict("ur")["rider.quote.circleFirst.available"]).not.toContain("پھر خود بخود سب کو");
  });

  it("يقرأُ تنفيذَ WR-76 الذي يصفُه: التوسيعُ عندَ انتهاءِ المهلةِ أو رفضِ الجميع (ADR 0338)", () => {
    expect(RELEASE_CIRCLE_PRIORITY_SQL).toContain("release_circle_priority_if_all_declined");
  });
});
