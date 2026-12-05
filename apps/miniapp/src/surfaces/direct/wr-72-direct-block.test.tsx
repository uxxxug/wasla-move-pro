/**
 * الغرض: `WR-72` (ADR 0334) — واجهةُ المحادثةِ المباشرةِ لا تكشفُ الحظر:
 *   الغرفةُ المحظورةُ تختفي كغرفةٍ لا وجودَ لها (قبلَ الفتحِ وبعدَه)، ومحادثةُ الطلبِ كما كانت،
 *   ونصوصُ «سائقوني المفضّلون» و«عملائي» وغرفةِ المحادثةِ في العربيّةِ والإنجليزيّةِ والأورديّةِ بلا كلمةِ حظر.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/direct
 *
 * حدٌّ معلَن: لا بيئةَ DOM في المستودع؛ يُقاسُ القرارُ (`chatHidden`) والتوصيلُ والنصوص. والرسمُ في المتصفّحِ
 * (Playwright 360/390 × ar/en/ur × فاتح/داكن) دليلٌ آليٌّ في `docs/evidence/` لا WebView تيليجرام حقيقيّ.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json";
import { chatHidden } from "../chat/OrderChat.tsx";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** ما يقرؤه الطرفانِ في السطحِ المباشر: القائمتانِ وغرفةُ المحادثة. */
const DIRECT_PREFIXES = [
  "rider.favorites.",
  "driver.clients.",
  "rider.active.chat.",
  "driver.job.chat.",
] as const;

/** كلماتُ الحظرِ في اللغاتِ الثلاث — لا يجوزُ أن يسمّيَ نصٌّ سببَ اختفاءِ الغرفة. */
const BLOCK_WORDS = /حظر|محظور|حجب|محجوب|\bblock|\bban(ned)?\b|بلاک|بلاك|مسدود|پابندی/i;

describe("WR-72 — الغرفةُ المحظورةُ تختفي كغرفةٍ لا وجودَ لها", () => {
  it("قبلَ الفتح: `not_found` بلا لقطةٍ يُخفي البطاقةَ في المحادثتين", () => {
    expect(chatHidden("not_found", false, false)).toBe(true);
    expect(chatHidden("not_found", false, true)).toBe(true);
  });

  it("بعدَ الفتح: المباشرةُ تختفي ولا تبقى رسائلُها على الشاشة؛ ومحادثةُ الطلبِ كما كانت", () => {
    expect(chatHidden("not_found", true, true)).toBe(true);
    expect(chatHidden("not_found", true, false)).toBe(false);
  });

  it("غيرُ `not_found` لا يُخفي شيئًا (عطلُ الشبكةِ والجلسةِ يُعرَضانِ بنصّيهما العامّين)", () => {
    for (const failure of [null, "network", "session", "closed", "rejected"] as const) {
      expect(chatHidden(failure, true, true)).toBe(false);
      expect(chatHidden(failure, false, true)).toBe(false);
    }
  });

  it("الغرفةُ المباشرةُ وحدَها تطلبُ الاختفاء", () => {
    expect(read("./DirectThreadPanel.tsx")).toContain("goneWhenNotFound");
    for (const path of ["../rider/active/ActiveRideScreen.tsx", "../driver/job/JobScreen.tsx"]) {
      let source = "";
      try {
        source = read(path);
      } catch {
        continue;
      }
      expect(source).not.toContain("goneWhenNotFound");
    }
  });

  it("بعدَ الاختفاء: لا اسمَ ولا تقييمَ ولا شارةَ ولا إعداداتِ ولا زرَّ مفضّلة — كغرفةٍ لم توجَد", () => {
    const panel = read("./DirectThreadPanel.tsx");
    expect(panel).toContain("onGone={markGone}");
    expect(panel).toContain("const shownName = gone ? null : name;");
    expect(panel).toContain("const shownMeta = gone ? null : meta;");
    expect(panel).toContain("const shownState = gone ? null : state;");
    expect(panel).toContain("favorite && !gone ?");
    expect(panel).toContain("{gone ? null : footer}");
    const chat = read("../chat/OrderChat.tsx");
    expect(chat).toContain(
      "const gone = goneWhenNotFound && chatHidden(failure, snapshot !== null, true);",
    );
    expect(chat).toContain("if (gone) onGoneRef.current?.();");
  });
});

describe("WR-72 — لا نصَّ يكشفُ سببَ اختفاءِ الغرفة (ar/en/ur)", () => {
  for (const [language, dictionary] of [
    ["ar", ar],
    ["en", en],
    ["ur", ur],
  ] as const) {
    it(`${language}: نصوصُ السطحِ المباشرِ بلا كلمةِ حظر`, () => {
      const entries = Object.entries(dictionary as Record<string, string>).filter(([key]) =>
        DIRECT_PREFIXES.some((prefix) => key.startsWith(prefix)),
      );
      expect(entries.length).toBeGreaterThan(40);
      const leaks = entries.filter(([, value]) => BLOCK_WORDS.test(value));
      expect(leaks).toEqual([]);
    });
  }

  it("الشاشتانِ لا تحملانِ فرعًا خاصًّا بالحظر", () => {
    for (const path of [
      "../rider/favorites/FavoritesScreen.tsx",
      "../driver/clients/ClientsScreen.tsx",
      "./DirectThreadPanel.tsx",
      "./direct-api.ts",
    ]) {
      expect(read(path)).not.toMatch(/blocked|BLOCKED|ACCOUNT_BLOCKED/);
    }
  });
});
