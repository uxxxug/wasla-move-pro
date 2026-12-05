/**
 * الغرض: حواجزُ إصلاحاتِ شاشةِ مَهمّةِ السائقِ (`WR-61` · FX-01 · Wasla Trust 1A · المجموعة 1):
 *   توستُ النجاحِ في الأعلى، وعزلُ «قطع الرحلة» و«تعذّر الإكمال» في لوحِ استثناءاتٍ مطويٍّ،
 *   واستغاثةٌ مستقلّةٌ بتأكيدَين، وقراءةٌ بعدَ الكتابةِ تنشرُ سياسةَ البثِّ فوراً، وورقةُ أنماطٍ
 *   منفصلةٌ لا تُزادُ في `global.css`.
 * الحالة: منفَّذٌ فعليّاً — `WR-61`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/job
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
/** الشِّفرةُ بلا تعليقاتٍ — كي لا يُقاسَ نصُّ شرحٍ على أنَّه سلوك. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const JOB = code(read("./JobScreen.tsx"));
const OFFERS = code(read("../offers/OffersScreen.tsx"));
const FIXES_CSS = read("../../../styles/driver-mission-fixes.css");
const GLOBAL_CSS = read("../../../styles/global.css");
const MAIN = read("../../../main.tsx");

/** مقطعُ `<div className="<cls>">` حتّى إغلاقِه المتوازن (وإن كُسِرَت سماتُه على أسطر). */
function block(src: string, cls: string): string {
  const opening = new RegExp(`<div\\s+className="${cls}"`).exec(src);
  if (opening === null) return "";
  const start = opening.index;
  let depth = 0;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = start;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return src.slice(start, m.index + m[0].length);
  }
  return src.slice(start);
}

describe("FX-01 — عزلُ الأفعالِ الخطيرةِ عن شريطِ الطَور", () => {
  const actions = block(JOB, "djb__actions");
  const exceptions = block(JOB, "djb__exceptions");

  it("شريطُ أفعالِ الطَورِ لا يحملُ قطعاً ولا تعذّراً ولا استغاثة", () => {
    expect(actions).toContain("djb__advance");
    expect(actions).not.toContain("djb__abort");
    expect(actions).not.toContain("djb__cannot");
    expect(actions).not.toContain("djb__sos");
  });

  it("«قطع الرحلة» و«تعذّر الإكمال» داخلَ لوحِ استثناءاتٍ يُفتَحُ عمداً", () => {
    expect(exceptions).toContain('className="djb__exceptions-toggle"');
    expect(exceptions).toContain("aria-expanded={exceptionsOpen}");
    expect(exceptions).toContain('className="djb__abort"');
    expect(exceptions).toContain("djb__abort-send");
    expect(exceptions).toContain('className="djb__cannot-arm"');
    expect(exceptions).toContain("djb__cannot-send");
    // بعدَ فتحِ اللوحِ: لكلٍّ تأكيدٌ بخطوتَين (تسليحٌ ثمَّ إرسال).
    expect(exceptions).toMatch(/setAbortState\(\{ kind: "armed" \}\)/);
    expect(exceptions).toMatch(/setCannot\(\{ kind: "armed" \}\)/);
    expect(exceptions).toContain("{exceptionsOpen ? (");
  });

  it("الاستغاثةُ شريطٌ مستقلٌّ في رأسِ المَهمّةِ، والإرسالُ بعدَ تأكيدٍ ثانٍ فقط", () => {
    const sos = block(JOB, "djb__sos djb__sos--top");
    expect(sos).not.toBe("");
    expect(JOB.indexOf("djb__sos djb__sos--top")).toBeLessThan(JOB.indexOf("djb__chat-dock"));
    expect(JOB.indexOf("djb__sos djb__sos--top")).toBeLessThan(JOB.indexOf('"djb__actions"'));
    // اللمسةُ الأولى تُسلِّحُ ولا تُرسِل؛ `sendSos` لا يُنادى إلّا من داخلِ التأكيد.
    expect(sos).toContain('setSos({ kind: "armed" })');
    const confirm = block(sos, "djb__sos-confirm");
    expect(confirm).toContain("sendSos()");
    expect(sos.replace(confirm, "")).not.toContain("sendSos()");
  });
});

describe("FX-01 — توستُ النجاحِ في أعلى الشاشة", () => {
  it("نجاحُ الوصولِ والبدءِ يُقالُ في `UiToast` داخلَ `djb__toast` في الغرفةِ الملتصقةِ تحتَ المحادثة", () => {
    // مراجعةُ المالكِ: التوستُ لا يُغطّي المحادثةَ ولا الاستغاثةَ — يلتصقُ مع الغرفةِ تحتَ شريطِها.
    const dock = block(JOB, "djb__chat-dock");
    expect(dock).toContain('<div className="djb__toast">');
    expect(dock.indexOf("<OrderChat")).toBeLessThan(dock.indexOf('<div className="djb__toast">'));
    expect(JOB).toMatch(/<UiToast\s+tone="ok"\s+message=\{t\(act\.key\)\}/);
    const rule = /\.djb__toast \{[^}]*\}/.exec(FIXES_CSS)?.[0] ?? "";
    expect(rule).not.toBe("");
    expect(rule).not.toContain("position: fixed");
    expect(rule).not.toContain("z-index");
  });

  it("لا سطرَ نجاحٍ في أسفلِ بطاقةِ المَهمّةِ القائمة", () => {
    const ready = JOB.slice(JOB.indexOf("const job = state.job;"));
    expect(ready).not.toContain('className="djb__done"');
  });
});

describe("LocationBroadcast — السياسةُ تُنشَرُ فوراً بعدَ الكتابة", () => {
  it("أفعالُ المَهمّةِ تعيدُ القراءةَ قراءةً بعدَ كتابةٍ (`refresh`) لا انضماماً", () => {
    expect(JOB).toContain('await load("write");');
    expect(JOB).toMatch(/after === "write" \? readAfterWrite\(\) : readJob\(\)/);
    expect(JOB).toContain("refreshDriverActiveJob");
    // القطعُ يُنهي الرحلةَ وينتقلُ إلى الملخّص — وسياستُه تُقرأُ فوراً.
    const abort = JOB.slice(JOB.indexOf("const sendAbort"), JOB.indexOf("const runAction"));
    expect(abort).toContain("void readAfterWrite()");
  });

  it("نجاحُ تبديلِ التوافرِ يطلبُ القراءةَ فوراً", () => {
    const handler = OFFERS.slice(OFFERS.indexOf("const handleAvailability"));
    const success = handler.slice(0, handler.indexOf("catch"));
    expect(success).toContain("await setAvailability(next);");
    expect(success).toContain("void afterAvailability()");
    expect(OFFERS).toContain("refreshDriverActiveJob");
  });
});

describe("الأنماطُ — ورقةٌ منفصلةٌ لا تُزادُ في global.css", () => {
  it("أصنافُ الإصلاحِ في `driver-mission-fixes.css` وحدَها", () => {
    for (const cls of [".djb__toast", ".djb__sos--top", ".djb__exceptions", ".djb__sos-confirm"]) {
      expect(FIXES_CSS).toContain(`${cls} {`);
      expect(GLOBAL_CSS).not.toContain(`${cls} {`);
    }
    expect(MAIN).toContain('import "./styles/driver-mission-fixes.css";');
  });

  it("لا `wn-*` ولا `--wn-*` في الورقتَين — تلكَ لأسطحِ الشبكةِ المعزولة", () => {
    for (const css of [FIXES_CSS, GLOBAL_CSS]) {
      expect(css).not.toMatch(/\.wn-[a-z]/);
      expect(css).not.toMatch(/--wn-[a-z]/);
    }
  });

  it("مسطّحٌ: لا @layer ولا !important", () => {
    const rules = FIXES_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules).not.toContain("@layer");
    expect(rules).not.toContain("!important");
  });
});

describe("ScreenFrame — الشريطُ السفليُّ يرسو حيثُ يلتصق", () => {
  it("إطارُ الهيكلِ ذو الجذرِ المُبوَّبِ يُسقِطُ صفَّ فعلِه الفارغَ وحاشيتَه السفلى", () => {
    const flat = GLOBAL_CSS.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    expect(flat).toContain(
      ".app-frame:has(> .app-frame__action:empty):has( .app-frame--nested > .app-frame__action > .app-frame__tabs ) { grid-template-rows: auto 1fr; }",
    );
    expect(flat).toContain(
      ".app-frame__content:has(.app-frame--nested > .app-frame__action > .app-frame__tabs) { padding-block-end: 0; }",
    );
  });
});
