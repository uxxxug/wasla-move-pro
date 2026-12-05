/** `WR-54` (ADR 0316) — السهمُ الذكيُّ الهادئ: متى يُشيرُ وإلى أين، وكيفَ يسكت. */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DEFAULT_DELAY_MS,
  delayFor,
  MAX_SHOWS_PER_ID,
  MIN_DELAY_MS,
  type NudgeCandidate,
  parseNudge,
  pickNudge,
  placeNudge,
} from "./quiet-guide.ts";

const attrs = (over: Partial<Record<string, string | null>> = {}) => ({
  id: "x",
  label: "اضغط هنا",
  kind: null,
  delay: null,
  priority: null,
  ...over,
});

const candidate = (over: Partial<NudgeCandidate> = {}): NudgeCandidate => ({
  id: "a",
  label: "l",
  kind: "attention",
  delayMs: 5000,
  priority: 0,
  order: 0,
  ...over,
});

describe("WR-54 — قراءةُ `data-nudge`", () => {
  it("بلا معرّفٍ أو نصٍّ لا إشارة", () => {
    expect(parseNudge(attrs({ id: "" }), 0)).toBeNull();
    expect(parseNudge(attrs({ label: "  " }), 0)).toBeNull();
  });

  it("الافتراضيّ: انتباهٌ بانتظارِه، والخطوةُ أطول، والحدُّ الأدنى محفوظ", () => {
    expect(parseNudge(attrs(), 0)?.delayMs).toBe(DEFAULT_DELAY_MS.attention);
    expect(parseNudge(attrs({ kind: "step" }), 0)?.delayMs).toBe(DEFAULT_DELAY_MS.step);
    expect(DEFAULT_DELAY_MS.step).toBeGreaterThan(DEFAULT_DELAY_MS.attention);
    expect(parseNudge(attrs({ delay: "10" }), 0)?.delayMs).toBe(MIN_DELAY_MS);
    expect(parseNudge(attrs({ delay: "abc" }), 0)?.delayMs).toBe(DEFAULT_DELAY_MS.attention);
  });
});

describe("WR-54 — متى يُشير", () => {
  const base = {
    now: 100_000,
    lastActivity: 0,
    firstSeen: new Map<string, number>(["a", "s", "t", "h"].map((id) => [id, 0])),
    shows: new Map<string, number>(),
    stepGuideActive: false,
  };

  it("لا يُقاطِعُ المشغول: العدُّ من آخرِ تفاعل", () => {
    const c = candidate();
    expect(pickNudge({ ...base, candidates: [c], lastActivity: 98_000 })).toBeNull();
    expect(pickNudge({ ...base, candidates: [c], lastActivity: 90_000 })?.id).toBe("a");
  });

  it("ولا من لحظةِ ظهورِ العنصرِ قبلَ انقضاءِ المهلة", () => {
    const c = candidate();
    const firstSeen = new Map([["a", 99_000]]);
    expect(pickNudge({ ...base, candidates: [c], firstSeen })).toBeNull();
    expect(pickNudge({ ...base, candidates: [c], firstSeen: new Map() })).toBeNull();
  });

  it("يتباعدُ ثمّ يسكت: الانتظارُ يتضاعف، وبعدَ ثلاثٍ لا شيء", () => {
    const c = candidate();
    expect(delayFor(c, 0)).toBe(5000);
    expect(delayFor(c, 1)).toBe(10_000);
    expect(delayFor(c, 2)).toBe(20_000);
    const shows = new Map([["a", MAX_SHOWS_PER_ID]]);
    expect(pickNudge({ ...base, candidates: [c], shows })).toBeNull();
  });

  it("الانتباهُ (رسالةٌ · تقييم) قبلَ الخطوة، ثمّ الأولويّة، ثمّ ترتيبُ الصفحة", () => {
    const step = candidate({ id: "s", kind: "step", order: 0 });
    const att = candidate({ id: "t", order: 5 });
    expect(pickNudge({ ...base, candidates: [step, att] })?.id).toBe("t");
    const hi = candidate({ id: "h", priority: 2, order: 9 });
    expect(pickNudge({ ...base, candidates: [att, hi] })?.id).toBe("h");
  });

  it("لا يُنافسُ سهمَ الخطوةِ الأصليّ (`WR-44`) — ويبقى الانتباهُ مسموحاً", () => {
    const step = candidate({ id: "s", kind: "step" });
    const att = candidate({ id: "t" });
    expect(pickNudge({ ...base, candidates: [step], stepGuideActive: true })).toBeNull();
    expect(pickNudge({ ...base, candidates: [step, att], stepGuideActive: true })?.id).toBe("t");
  });
});

describe("WR-54 — إلى أين", () => {
  it("ظاهرٌ ⇒ فوقَه إن اتّسعَ وإلّا تحتَه؛ خارجَ الشاشة ⇒ السهمُ الخفيُّ عندَ الحافّة", () => {
    expect(placeNudge({ top: 300, bottom: 350 }, 800)).toBe("above");
    expect(placeNudge({ top: 20, bottom: 60 }, 800)).toBe("below");
    expect(placeNudge({ top: -200, bottom: -150 }, 800)).toBe("offscreen-up");
    expect(placeNudge({ top: 900, bottom: 950 }, 800)).toBe("offscreen-down");
  });
});

describe("WR-54 — الطبقةُ هادئةٌ ولا تحفظُ شيئاً", () => {
  const src = readFileSync(new URL("./QuietGuide.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../../styles/global.css", import.meta.url), "utf8");

  it("لا تخزينَ على الجهاز، ولا إشارةَ فوقَ نافذةٍ حواريّة", () => {
    expect(src).not.toContain(["local", "Storage"].join(""));
    expect(src).not.toContain(["session", "Storage"].join(""));
    expect(src).toContain('[aria-modal="true"]');
  });

  it("لا تحجبُ اللمس، وتحترمُ تخفيفَ الحركة", () => {
    const at = css.indexOf("\n.qg {");
    expect(css.slice(at, css.indexOf("}", at))).toContain("pointer-events: none");
    expect(css).toContain(
      ".qg__ring,\n  .qg__arrow,\n  .qg__cue,\n  .qg-edge {\n    animation: none;",
    );
  });

  it("مُركَّبةٌ مرّةً في الإطار، والسطوحُ للراكبِ والسائقِ موسومة", () => {
    const shell = readFileSync(new URL("../../shell/Shell.tsx", import.meta.url), "utf8");
    expect(shell).toContain("<QuietGuide />");
    const surfaces = [
      "../../surfaces/rider/home/HomeScreen.tsx",
      "../../surfaces/rider/quote/QuoteScreen.tsx",
      "../../surfaces/rider/search/RideCandidateCard.tsx",
      "../../surfaces/rider/active/ActiveRideScreen.tsx",
      "../../surfaces/rider/summary/RideSummaryScreen.tsx",
      "../../surfaces/driver/offers/OffersScreen.tsx",
      "../../surfaces/driver/offers/OfferDetailScreen.tsx",
      "../../surfaces/driver/job/JobScreen.tsx",
      "../../surfaces/driver/summary/DriverRideSummaryScreen.tsx",
      "../../surfaces/chat/OrderChat.tsx",
    ];
    for (const path of surfaces) {
      expect(readFileSync(new URL(path, import.meta.url), "utf8")).toContain("data-nudge");
    }
  });
});
