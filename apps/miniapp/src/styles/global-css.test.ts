/**
 * الغرض: `UI-CSS-01` — حارسُ بنيةِ `global.css`. دمجٌ متعارضٌ (DEC-36 × DEC-37) ترك ثمانيَ
 *   كتلٍ مفتوحةً، فصارت كلُّ قاعدةٍ بعدَها «متداخلةً» (CSS Nesting) تحتَ `.sup__faq .rf …`
 *   ولم تُطابِق شيئاً: نصفُ الأنماطِ (التسجيلُ، الطلبُ، السائقُ…) لم يُطبَّق وظهرَ التطبيقُ بلا تصميمٍ.
 *   البناءُ لم يُخفِق لأنَّ التداخلَ صالحٌ نحوياً — فالحارسُ هنا.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/styles
 * يُتوقع أن يستخدمه لاحقاً: CI
 * ملاحظات مستقبلية: إن اعتُمِدَ التداخلُ عمداً يوماً فليُستثنَ صراحةً هنا لا أن يُحذَفَ الحارسُ.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(import.meta.dir, "global.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

describe("global.css", () => {
  it("الأقواسُ متوازنةٌ", () => {
    let depth = 0;
    for (const ch of css) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });

  it("لا قاعدةَ متداخلةً داخلَ قاعدةٍ عاديّةٍ (التداخلُ مسموحٌ داخلَ @ فقط)", () => {
    const stack: string[] = [];
    let buffer = "";
    const nested: string[] = [];
    for (const ch of css) {
      if (ch === "{") {
        const prelude = buffer.trim();
        const parent = stack[stack.length - 1];
        if (parent !== undefined && !parent.startsWith("@") && !prelude.startsWith("@")) {
          nested.push(`${parent} → ${prelude}`.slice(0, 120));
        }
        stack.push(prelude.split(/[;}]/).pop()?.trim() ?? prelude);
        buffer = "";
      } else if (ch === "}") {
        stack.pop();
        buffer = "";
      } else if (ch === ";") {
        buffer = "";
      } else {
        buffer += ch;
      }
    }
    expect(nested).toEqual([]);
  });
});

/** جسمُ أوّلِ قاعدةٍ تحملُ المحدِّدَ بنصِّه (ضمنَ قائمةِ محدِّدات). */
function rule(selector: string): string | null {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = (m[1] as string).split(",").map((s) => s.trim());
    if (list.includes(selector)) return m[2] as string;
  }
  return null;
}

/** كلُّ القواعدِ التي تحملُ المحدِّدَ، مدموجةً (يُعرَّفُ الصنفُ أحيانًا على مراحل). */
function rules(selector: string): string {
  let out = "";
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = (m[1] as string).split(",").map((s) => s.trim());
    if (list.includes(selector)) out += m[2] as string;
  }
  return out;
}

describe("WR-77: عيوبُ الواجهةِ لا تعود", () => {
  it("زرُّ «متابعة» في التسجيل بلونِ العلامة لا زرَّ المتصفّحِ الرماديِّ (`2px outset`)", () => {
    const submit = rules(".ob__submit");
    expect(submit).not.toBe("");
    expect(submit).toMatch(/background:\s*var\(--ui-brand\)/);
    expect(submit).toMatch(/border:\s*0/);
    expect(submit).toMatch(/color:\s*var\(--ui-brand-on\)/);
  });

  it("مربّعاتُ الاختيارِ والأزرارُ الدائريّةُ بلونِ العلامة", () => {
    const accent = rule('input[type="checkbox"]');
    expect(accent).toMatch(/accent-color:\s*var\(--ui-brand\)/);
    expect(rule('input[type="radio"]')).toMatch(/accent-color:\s*var\(--ui-brand\)/);
  });

  it("سطرُ التوفّرِ يلتفُّ والحالةُ لها عرضٌ أدنى (كانت الأرديّةُ كلمةً في كلِّ سطر)", () => {
    expect(rules(".dof__availability")).toMatch(/flex-wrap:\s*wrap/);
    expect(rules(".dof__availability-state")).toMatch(/min-inline-size:\s*8rem/);
  });

  it("سطرُ «مشاوير معًا» يلتفُّ سطرَين لا يُقصُّ", () => {
    const meta = rules(".dc__meta");
    expect(meta).toMatch(/line-clamp:\s*2/);
    expect(meta).not.toMatch(/white-space:\s*nowrap/);
  });

  it("المدنُ في التسجيلِ بلا إطارِ `fieldset` المتصفّح", () => {
    expect(rules(".ob__cities")).toMatch(/border:\s*0/);
    expect(rules(".ob__city")).toMatch(/border-radius:/);
  });
});
