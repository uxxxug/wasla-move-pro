/**
 * الغرض: حارسُ `UX-3` («الأرقامُ تبقى 0-9») — `WR-77`.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/system
 * يُتوقع أن يستخدمه لاحقاً: CI
 * ملاحظات مستقبلية: كانت جداولُ الدوائرِ وبطاقةُ وصلة وساعةُ المحادثةِ وتاريخُ البلاغاتِ تكتبُ «٠٧:٣٠»،
 *   ودفترُ الإحالاتِ يكتبُ الصفرَ نقطةً («معلّق: ٠ ر.س»). المسحُ أدناه يمنعُ عودةَ `Intl` بوسمِ لغةٍ عارٍ.
 */
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { formatLatinNumber, latinDigitsLocale } from "./latin-digits.ts";

const ARABIC_INDIC = /[\u0660-\u0669\u06f0-\u06f9]/;

describe("latinDigitsLocale", () => {
  it("يضيفُ `nu-latn` لكلِّ لغاتِ الواجهة", () => {
    expect(latinDigitsLocale("ar")).toBe("ar-u-nu-latn");
    expect(latinDigitsLocale("ur")).toBe("ur-u-nu-latn");
    expect(latinDigitsLocale("en")).toBe("en-u-nu-latn");
  });

  it("يحترمُ امتدادًا قائمًا ولا يكرّرُ `-u-` ولا `-nu-`", () => {
    expect(latinDigitsLocale("ar-u-ca-gregory")).toBe("ar-u-ca-gregory-nu-latn");
    expect(latinDigitsLocale("ar-SA-u-nu-latn")).toBe("ar-SA-u-nu-latn");
  });

  it("ساعةٌ وتاريخٌ بالعربيّةِ والأرديّةِ بلا أرقامٍ هنديّة", () => {
    const at = new Date(Date.UTC(2026, 11, 3, 7, 30));
    for (const lang of ["ar", "ur", "ar-u-ca-gregory"]) {
      const clock = new Intl.DateTimeFormat(latinDigitsLocale(lang), {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }).format(at);
      expect(clock).not.toMatch(ARABIC_INDIC);
      expect(clock).toMatch(/30/);
      const date = new Intl.DateTimeFormat(latinDigitsLocale(lang), { dateStyle: "medium" }).format(
        at,
      );
      expect(date).not.toMatch(ARABIC_INDIC);
      expect(date).toMatch(/2026/);
    }
  });
});

describe("formatLatinNumber", () => {
  it("الصفرُ «0» لا «٠»، والمبالغُ بأرقامٍ لاتينيّة", () => {
    expect(formatLatinNumber(0, "ar")).toBe("0");
    expect(formatLatinNumber(1250, "ar")).not.toMatch(ARABIC_INDIC);
    expect(formatLatinNumber(1250, "ar").replace(/\D/g, "")).toBe("1250");
    expect(formatLatinNumber(1250, "ur").replace(/\D/g, "")).toBe("1250");
  });
});

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe("مسحُ الشيفرة: لا `Intl` بوسمِ لغةٍ عارٍ", () => {
  const root = resolve(import.meta.dir, "..");
  const files = sources(root);

  it("يجدُ ملفاتِ الواجهة", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("كلُّ `Intl.DateTimeFormat/NumberFormat` بوسمٍ متغيّرٍ يمرُّ عبر `latinDigitsLocale` أو `nu-latn`", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      for (const m of text.matchAll(/Intl\.(?:DateTimeFormat|NumberFormat)\(\s*([^,)]*)/g)) {
        const arg = (m[1] ?? "").trim();
        if (arg === "") continue; // المنطقةُ الزمنيّةُ للجهاز: `Intl.DateTimeFormat().resolvedOptions()`
        if (/latinDigitsLocale\(|nu-latn|^"en-US/.test(arg)) continue;
        if (/^language\s*===\s*"ar"\s*\?/.test(arg)) continue; // direct-view: فرعُ ar-SA-u-nu-latn
        offenders.push(`${file.slice(root.length + 1)}: ${arg}`);
      }
      for (const m of text.matchAll(/toLocale(?:String|DateString|TimeString)\(\s*["'`](ar|ur)/g))
        offenders.push(`${file.slice(root.length + 1)}: toLocale…("${m[1]}")`);
    }
    expect(offenders).toEqual([]);
  });
});
