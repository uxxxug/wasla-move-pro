/**
 * الغرض: `WR-17` (2026-11-14) — خطواتٌ أقلُّ لطالبِ الخدمةِ بلا حذفِ أساس:
 *   1. مكانٌ محفوظٌ أو وجهةٌ سابقةٌ تُعتمَدُ بعدَ مصادقتِها بلا ضغطةِ تأكيدٍ ثانية، و«رجوع» لا يدورُ.
 *   2. نقطةُ الالتقاطِ في المشوارِ تقرأُ موقعَ الجهازِ عندَ الفتحِ، ويؤكِّدُها الراكبُ بنفسِه.
 *   3. حقولُ المكانِ الاختياريّةُ مطويّةٌ تحتَ سطرٍ واحدٍ، وكلُّها باقية.
 *   4. نقطةُ الجهازِ بلا اسمٍ تُعرَضُ «موقعك الحالي».
 *   (والخامسُ — تنبيهُ `WR-33` فوقَ زرِّ الإرسالِ والزرُّ إقرارُه — في `wr-33-prepay-warning.test.tsx`.)
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider
 *
 * لا بيئةَ DOM في المستودع: المُخفِّضُ يُختبَرُ سلوكًا، والشاشةُ بـ`renderToStaticMarkup` وحرسِ المصدر،
 * والسلوكُ في المتصفّحِ موثَّقٌ بلقطاتٍ في `docs/evidence/ui/WR-17-fewer-steps-20261114.md`.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json" with { type: "json" };
import en from "../../../../../packages/shared/i18n/miniapp/en.json" with { type: "json" };
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json" with { type: "json" };
import type { ConfirmedDestination } from "./destination/DestinationScreen.tsx";
import { DestinationScreen } from "./destination/DestinationScreen.tsx";
import type { ChosenDestination } from "./home/HomeScreen.tsx";
import {
  initialRiderFlow,
  type RiderFlowAction,
  riderFlowHandlers,
  riderFlowReducer,
  riderFlowView,
} from "./rider-flow.ts";

const SAVED_HOME: ChosenDestination = {
  label: "البيت",
  lat: 24.5,
  lng: 39.58,
  service: "transport",
};
const SAVED_SHOP: ChosenDestination = { ...SAVED_HOME, label: "المحل", service: "delivery" };
const HOME: ConfirmedDestination = { label: "البيت", lat: 24.5, lng: 39.58, cityCode: "MED" };
const OFFICE: ConfirmedDestination = { label: "المكتب", lat: 24.47, lng: 39.61, cityCode: "MED" };

const SCREEN = readFileSync(
  new URL("./destination/DestinationScreen.tsx", import.meta.url),
  "utf8",
);
const QUOTE = readFileSync(new URL("./quote/QuoteScreen.tsx", import.meta.url), "utf8");
const ROOT = readFileSync(new URL("./RiderRoot.tsx", import.meta.url), "utf8");

describe("WR-17 — اعتمادُ المحفوظِ بلا ضغطةٍ ثانية، و«رجوع» بلا حلقة", () => {
  it("مشوار: محفوظٌ يُعتمَدُ تلقائيًّا ← الاقتباس؛ و«رجوع» منه إلى الرئيسيّةِ لا إلى شاشةٍ تعتمدُ نفسَها", () => {
    let s = riderFlowReducer(initialRiderFlow(), { type: "choose", chosen: SAVED_HOME });
    s = riderFlowReducer(s, { type: "confirm", confirmed: HOME, auto: true });
    expect(riderFlowView(s).screen).toBe("quote");
    s = riderFlowReducer(s, { type: "back" });
    expect(riderFlowView(s)).toEqual({ screen: "home" });
    expect(s.stack.stack).toHaveLength(0);
    expect(s.chosen).toBeNull();
  });

  it("الاعتمادُ بالضغطِ كما كان: «رجوع» يقفُ على شاشةِ الوجهةِ لتُغيَّر", () => {
    let s = riderFlowReducer(initialRiderFlow(), { type: "choose", chosen: SAVED_HOME });
    s = riderFlowReducer(s, { type: "confirm", confirmed: HOME });
    s = riderFlowReducer(s, { type: "back" });
    expect(riderFlowView(s)).toEqual({ screen: "destination", chosen: SAVED_HOME });
  });

  it("توصيل: استلامٌ محفوظٌ تلقائيٌّ ← الوجهة؛ الرجوعُ من الاقتباسِ إلى الوجهةِ ثمَّ إلى الرئيسيّة", () => {
    let s = riderFlowReducer(initialRiderFlow(), { type: "choose", chosen: SAVED_SHOP });
    s = riderFlowReducer(s, { type: "confirm", confirmed: HOME, auto: true });
    expect(riderFlowView(s).screen).toBe("dropoff");
    s = riderFlowReducer(s, { type: "confirm", confirmed: OFFICE });
    expect(riderFlowView(s).screen).toBe("quote");
    s = riderFlowReducer(s, { type: "back" });
    expect(riderFlowView(s).screen).toBe("dropoff");
    s = riderFlowReducer(s, { type: "back" });
    expect(riderFlowView(s)).toEqual({ screen: "home" });
  });

  it("الاختيارُ الجديدُ يبدأُ بلا أثرٍ من اعتمادٍ تلقائيٍّ سابق", () => {
    let s = riderFlowReducer(initialRiderFlow(), { type: "choose", chosen: SAVED_HOME });
    s = riderFlowReducer(s, { type: "confirm", confirmed: HOME, auto: true });
    s = riderFlowReducer(s, { type: "handoff" });
    s = riderFlowReducer(s, {
      type: "choose",
      chosen: { label: "الحرم", lat: null, lng: null, service: "transport" },
    });
    s = riderFlowReducer(s, { type: "confirm", confirmed: OFFICE });
    s = riderFlowReducer(s, { type: "back" });
    expect(riderFlowView(s).screen).toBe("destination");
  });

  it("المُعالِجُ يمرِّرُ وسمَ الاعتمادِ التلقائيِّ وحدَه ولا يخترعُه", () => {
    const seen: RiderFlowAction[] = [];
    const handlers = riderFlowHandlers(
      (action) => seen.push(action),
      () => {},
    );
    handlers.onConfirmed(HOME);
    handlers.onConfirmed(HOME, { auto: true });
    handlers.onConfirmed(HOME, { auto: false });
    expect(seen).toEqual([
      { type: "confirm", confirmed: HOME },
      { type: "confirm", confirmed: HOME, auto: true },
      { type: "confirm", confirmed: HOME },
    ]);
  });

  it("حارسُ المصدر: الاعتمادُ التلقائيُّ لمحفوظٍ (`SAVED`) مقبولٍ بلا مانعٍ فقط، ومرّةً واحدة", () => {
    expect(SCREEN).toContain(
      'if (pick.kind !== "accepted" || pick.origin.source !== "SAVED") return;',
    );
    expect(SCREEN).toContain("if (judge(pick) !== null) return;");
    expect(SCREEN).toContain("autoConfirmPending.current = false;");
    expect(SCREEN).toContain("deliver?.(build(pick), { auto: true });");
    // الشاشةُ الأولى وحدَها تعتمدُ المحفوظ؛ وجهةُ التوصيلِ والالتقاطُ بلا `initialPoint` أصلًا.
    expect(ROOT.match(/autoConfirmSaved/g)?.length).toBe(1);
  });
});

describe("WR-51 (يَنسخُ قراءةَ WR-17 التلقائيّة) — لا قراءةَ للموقعِ إلّا بطلبٍ صريح", () => {
  it("لا `autoLocate` في الشاشتَين: الالتقاطُ لا يُقرأُ عندَ الفتح", () => {
    expect(QUOTE).not.toContain("autoLocate");
    expect(SCREEN).not.toContain("autoLocate");
  });

  it("القراءةُ في مسارِ ضغطةِ الراكبِ وحدَها: لا `useEffect` يستدعي `pickMyLocation`", () => {
    expect(SCREEN).toContain("void pickMyLocation()");
    expect(SCREEN).not.toContain("autoLocatePending");
    expect(SCREEN).not.toContain("}, [pickMyLocation]);");
  });

  it("لا قراءةَ عندَ التركيب (سلوكُ `WR-16D` صارَ القاعدةَ في كلِّ غرض)", () => {
    let reads = 0;
    renderToStaticMarkup(
      <DestinationScreen
        initialLanguage="ar"
        readDeviceLocation={async () => {
          reads += 1;
          return { ok: false, reason: "denied" } as never;
        }}
      />,
    );
    expect(reads).toBe(0);
  });
});

describe("WR-17 — الحقولُ الاختياريّةُ مطويّة، والاسمُ «موقعك الحالي»", () => {
  it("الرابطُ والاسمُ والملاحظاتُ كلُّها في الصفحة، تحتَ سطرٍ واحدٍ يُفتَح", () => {
    const html = renderToStaticMarkup(<DestinationScreen initialLanguage="ar" purpose="pickup" />);
    expect(html).toContain('class="rd__place-more"');
    expect(html).toContain(ar["rider.place.more"]);
    for (const id of ['id="rd-paste"', 'id="rd-label"', 'id="rd-notes"'])
      expect(html).toContain(id);
    const summaryAt = html.indexOf("rd__place-summary");
    expect(summaryAt).toBeGreaterThan(0);
    expect(html.indexOf('id="rd-paste"')).toBeGreaterThan(summaryAt);
  });

  it("المفتاحانِ الجديدانِ في اللغاتِ الثلاث، و«موقعك الحالي» للعرضِ لنقطةِ الجهازِ وحدَها", () => {
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      for (const key of ["rider.place.currentLocation", "rider.place.more"]) {
        expect((dict[key] ?? "").trim().length).toBeGreaterThan(0);
      }
    }
    expect(ar["rider.place.currentLocation"]).toBe("موقعك الحالي");
    expect(SCREEN).toContain(
      'return source === "DEVICE" ? "rider.place.currentLocation" : "rider.place.unnamedPoint";',
    );
    // الاسمُ المُرسَلُ يبقى ما كتبَه الراكبُ (`LOC-TRUST-01`) — لا يُرسَلُ «موقعك الحالي» اسمًا.
    expect(SCREEN).toContain("label: userLabel,");
  });
});
