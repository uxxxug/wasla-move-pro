/**
 * الغرض: حاجزُ عزلِ رموزِ «شبكة وصلة» (WR-60 · ADR 0323) — شرطُ الحزمةِ الإلزاميُّ
 *   (`Specs/Implementation-Notes.md` §1): لا تُحقَنُ أنماطُ الشبكةِ في `global.css` القديم.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/styles/wasla-network
 */

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import tokens from "./tokens.json";

const DIR = "apps/miniapp/src/styles/wasla-network";
const CSS = readFileSync(join(DIR, "tokens.css"), "utf8");
const GLOBAL = readFileSync("apps/miniapp/src/styles/global.css", "utf8");

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function kebab(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function leaves(node: Record<string, unknown>, path: string[] = []): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith("$") || (path.length === 0 && k === "meta")) continue;
    const next = [...path, kebab(k)];
    if (typeof v === "object" && v !== null)
      out.push(...leaves(v as Record<string, unknown>, next));
    else out.push([`--wn-${next.join("-")}`, String(v)]);
  }
  return out;
}

function declared(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of withoutComments(css).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(m[1] as string, (m[2] as string).trim());
  }
  return map;
}

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else out.push(p);
  }
  return out;
}

describe("رموزُ شبكةِ وصلة: التطابقُ مع tokens.json", () => {
  it("كلُّ ورقةٍ في tokens.json متغيّرٌ بالقيمةِ نفسِها، ولا متغيّرَ زائد", () => {
    const expected = leaves(tokens as Record<string, unknown>);
    const actual = declared(CSS);
    expect(expected.length).toBeGreaterThan(30);
    expect([...actual.keys()].sort()).toEqual(expected.map(([k]) => k).sort());
    for (const [name, value] of expected) expect(actual.get(name)).toBe(value);
  });

  it("الحزمةُ 2.1.0 والقرارُ الخيارُ A", () => {
    expect(tokens.meta.version).toBe("2.1.0");
    expect(tokens.meta.navigationDecision).toContain("Option A");
  });
});

describe("رموزُ شبكةِ وصلة: العزل", () => {
  const body = withoutComments(CSS);

  it("كلُّ متغيّرٍ بالبادئةِ `--wn-`", () => {
    for (const name of declared(CSS).keys()) expect(name.startsWith("--wn-")).toBe(true);
  });

  it("محصورٌ في `[data-wasla-network]`: لا `:root` ولا `*` ولا `body` ولا `html`", () => {
    const selectors = [...body.matchAll(/([^{}]+)\{/g)].map((m) => (m[1] as string).trim());
    expect(selectors).toEqual([":where([data-wasla-network])"]);
    expect(body).not.toMatch(/:root|(^|[\s,}])\*|\bbody\b|\bhtml\b/);
  });

  it("لا `@import` ولا خطَّ بعيدًا ولا `url(` (أصلٌ واحدٌ للأصول)", () => {
    expect(body).not.toMatch(/@import|url\(|fonts\.googleapis|@font-face/);
  });

  it("`global.css` لا يذكرُ رموزَ الشبكةِ ولا حاويتَها ولا يستوردُها", () => {
    expect(GLOBAL).not.toMatch(/--wn-|data-wasla-network|wasla-network/);
  });

  /**
   * WR-62 (ADR 0325): المرحلةُ 0 انتهَت — الرموزُ تُستورَدُ الآنَ من شاشتَي «شبكتي» المؤجَّلتَينِ **وحدَهما**،
   * فتبقى خارجَ `index.html` والحِملِ الأوّل. وأيُّ مستورِدٍ آخرَ (`main.tsx` أو سطحٌ أوّلُ) يُسقِطُ الحاجز.
   */
  it("لا يُستورَدُ إلّا من شاشتَي «شبكتي» المؤجَّلتَين — لا من `main.tsx` ولا من سطحٍ أوّل", () => {
    const importers = filesUnder("apps/miniapp/src")
      .filter((p) => /\.(ts|tsx|css)$/.test(p) && !p.startsWith(DIR))
      .filter((p) => readFileSync(p, "utf8").includes("wasla-network/tokens"))
      .sort();
    expect(importers).toEqual(NETWORK_IMPORTERS);
  });

  it("`main.tsx` لا يستوردُ شيئًا من الشبكة (لا رموزَ ولا أنماطَ ولا شاشات)", () => {
    expect(readFileSync("apps/miniapp/src/main.tsx", "utf8")).not.toMatch(
      /wasla-network|\/network\//,
    );
  });
});

/** WR-62: المستورِدانِ الوحيدانِ لأوراقِ الشبكة — شاشتا التبويبِ في حزمةِ `wasla-network` المؤجَّلة. */
const NETWORK_IMPORTERS = [
  "apps/miniapp/src/surfaces/driver/network/DriverNetworkScreen.tsx",
  "apps/miniapp/src/surfaces/rider/network/NetworkRootScreen.tsx",
];

describe("أنماطُ «شبكتي» (WR-62 · ADR 0325): العزل", () => {
  const NETWORK = readFileSync(join(DIR, "network.css"), "utf8");
  const body = withoutComments(NETWORK);
  const selectors = [...body.matchAll(/([^{}]+)\{/g)].flatMap((m) =>
    (m[1] as string).split(",").map((x) => x.trim()),
  );

  it("كلُّ محدِّدٍ يبدأُ بـ`[data-wasla-network]` — لا قاعدةَ تتسرّبُ إلى ما سواها", () => {
    expect(selectors.length).toBeGreaterThan(20);
    for (const selector of selectors)
      expect(selector.startsWith("[data-wasla-network]")).toBe(true);
    expect(body).not.toMatch(/:root|(^|[\s,}])\*|\bbody\b|\bhtml\b/);
  });

  it("لا تُعرِّفُ متغيّرًا، ولا تقرأُ إلّا `--wn-` المعرَّفةَ في الرموز", () => {
    expect(declared(NETWORK).size).toBe(0);
    const known = new Set(declared(CSS).keys());
    const used = [...body.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1] as string);
    expect(used.length).toBeGreaterThan(10);
    for (const name of used) {
      expect(name.startsWith("--wn-"), name).toBe(true);
      expect(known.has(name), name).toBe(true);
    }
  });

  it("لا `@import` ولا خطَّ بعيدًا ولا `url(`", () => {
    expect(body).not.toMatch(/@import|url\(|fonts\.googleapis|@font-face/);
  });

  it("أصنافُها من كتلةِ `wn` وحدَها", () => {
    const classes = [...body.matchAll(/\.([a-z][a-z0-9_-]*)/g)].map((m) => m[1] as string);
    expect(classes.length).toBeGreaterThan(20);
    for (const name of classes) expect(name === "wn" || name.startsWith("wn__"), name).toBe(true);
  });

  it("`global.css` لا يذكرُ أنماطَها", () => {
    expect(GLOBAL).not.toMatch(/\.wn__|\.wn\b/);
  });
});

/** قاعدةُ المحدِّدِ بنصِّه الحرفيّ (أوّلُ تطابق) — جسمُها بلا تعليقات. */
function ruleBody(css: string, selector: string): string | null {
  const body = withoutComments(css);
  for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (m[1] as string).split(",").map((s) => s.trim());
    if (selectors.includes(selector)) return m[2] as string;
  }
  return null;
}

describe("WR-77: عيوبُ واجهةِ الشبكةِ لا تعود", () => {
  const NETWORK = readFileSync(join(DIR, "network.css"), "utf8");

  it("الزرُّ الأساسيُّ بلا أساسِ `8rem` (كانَ ارتفاعًا 128px في الحاوياتِ العموديّة)، والصفُّ وحدَه يقسمُه", () => {
    const btn = ruleBody(NETWORK, "[data-wasla-network] .wn__btn");
    expect(btn).not.toBeNull();
    expect(btn).not.toMatch(/8rem/);
    expect(btn).toMatch(/flex:\s*0 0 auto/);
    expect(ruleBody(NETWORK, "[data-wasla-network] .wn__actions > .wn__btn")).toMatch(
      /flex:\s*1 1 8rem/,
    );
  });

  it("الخطُّ الثابتُ والتباعدُ لحقلِ الرمزِ وحدَه — لا على `.wn__input` فتنفصلُ حروفُ العربيّة", () => {
    const input = ruleBody(NETWORK, "[data-wasla-network] .wn__input");
    expect(input).not.toBeNull();
    expect(input).not.toMatch(/monospace|letter-spacing/);
    const code = ruleBody(NETWORK, "[data-wasla-network] .wn__input--code");
    expect(code).toMatch(/monospace/);
    expect(code).toMatch(/letter-spacing/);
    const body = withoutComments(NETWORK);
    for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/letter-spacing/.test(m[2] as string))
        expect((m[1] as string).trim(), "letter-spacing").toMatch(
          /\.wn__(input--code|code-value)$/,
        );
    }
  });

  it("السمةُ الداكنةُ تغطّي البطاقةَ والحقلَ والزرّ", () => {
    const dark = '[data-wasla-network]:is([data-tg-scheme="dark"] [data-wasla-network])';
    for (const cls of [".wn__section--card", ".wn__input", ".wn__btn"])
      expect(ruleBody(NETWORK, `${dark} ${cls}`), cls).not.toBeNull();
    expect(ruleBody(NETWORK, `${dark} .wn__section--card`)).toMatch(/background:/);
  });

  it("مجموعةُ النموذجِ إطارٌ بزوايا الحزمة لا `groove` المتصفّح", () => {
    const field = ruleBody(NETWORK, "[data-wasla-network] fieldset.wn__field");
    expect(field).toMatch(/border-radius:\s*var\(--wn-radius-/);
    expect(field).toMatch(/border:\s*1px solid/);
    expect(ruleBody(NETWORK, '[data-wasla-network] input[type="checkbox"]')).toMatch(
      /accent-color:\s*var\(--wn-color-brand-primary\)/,
    );
  });
});
