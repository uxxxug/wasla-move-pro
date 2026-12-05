/**
 * الغرض: `WR-57` (ADR 0319) — دعوةُ متابعةِ صفحتَي وَصْلَة: سطرٌ في ترحيبِ `/start` للبوتَين بلا
 *   رسالةٍ زائدة (ECO-003)، ولا دعوةَ في `/help`، وصفحةُ الهبوطِ تحملُ الرابطَينِ أنفسَهما.
 * الحالة: اختبار وحدة.
 * ينتمي إلى: tests/unit
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  entryReplies,
  type MiniAppSurfaceConfig,
} from "../../packages/application/bots/miniapp-surface.ts";
import { SOCIAL_LINKS } from "../../packages/shared/social-links/index.ts";

const config: MiniAppSurfaceConfig = { mode: "miniapp", miniAppUrl: "https://app.example.com/" };
const ctx = (audience: "rider" | "driver", language = "ar") => ({
  audience,
  chatId: "42",
  language,
  registered: true,
});

describe("WR-57 — دعوةُ المتابعة", () => {
  it("ترحيبُ /start يحملُ الرابطَين للراكبِ والسائقِ في اللغاتِ الثلاث بلا رسالةٍ زائدة", () => {
    for (const audience of ["rider", "driver"] as const) {
      for (const language of ["ar", "en", "ur"]) {
        const replies = entryReplies(config, ctx(audience, language), "/start");
        expect(replies).toHaveLength(2);
        const welcome = replies[0]?.text ?? "";
        expect(welcome).toContain(SOCIAL_LINKS.facebook);
        expect(welcome).toContain(SOCIAL_LINKS.instagram);
        expect(welcome).not.toContain("{facebook}");
      }
    }
  });

  it("/help بلا دعوةِ متابعة", () => {
    const help = entryReplies(config, ctx("rider"), "/help");
    expect(help.some((r) => r.text.includes(SOCIAL_LINKS.facebook))).toBe(false);
  });

  it("صفحةُ الهبوطِ تحملُ الرابطَينِ أنفسَهما في قسمِ «تابِع وَصْلَة»", () => {
    const html = readFileSync("deploy/casaos/start-media/start.html", "utf8");
    expect(html).toContain('class="follow"');
    expect(html).toContain(`href="${SOCIAL_LINKS.facebook}"`);
    expect(html).toContain(`href="${SOCIAL_LINKS.instagram}"`);
    expect(html).toContain("howto.css?v=2");
    const css = readFileSync("deploy/casaos/start-media/howto.css", "utf8");
    expect(css).toContain(".follow-links");
  });

  it("الروابطُ https على مضيفَي الشبكتَين", () => {
    expect(new URL(SOCIAL_LINKS.facebook).host).toBe("www.facebook.com");
    expect(new URL(SOCIAL_LINKS.instagram).host).toBe("www.instagram.com");
  });
});
