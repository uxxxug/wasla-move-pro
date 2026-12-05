/**
 * الغرض: `WR-44` — «حدِّد على الخريطة» وسهمُ الخطوةِ التالية: حسابُ الخريطةِ، وحكمُ الخطوة،
 *   ورسمُ السهمِ في موضعِه، والنصوصُ في اللغاتِ الثلاث.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/destination
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../../packages/shared/i18n/miniapp/ar.json" with { type: "json" };
import en from "../../../../../../packages/shared/i18n/miniapp/en.json" with { type: "json" };
import ur from "../../../../../../packages/shared/i18n/miniapp/ur.json" with { type: "json" };
import { GuideArrow } from "../../../system/ui/GuideArrow.tsx";
import { destinationGuideStep, homeGuideStep, quoteGuideStep } from "../guide-steps.ts";
import { DestinationScreen } from "./DestinationScreen.tsx";
import { MapPinPicker } from "./MapPinPicker.tsx";
import {
  CITY_MAP_CENTERS,
  cityMapCenter,
  clampZoom,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  panCenter,
  project,
  roundPoint,
  tilesFor,
  unproject,
} from "./map-pin.ts";

const JEDDAH = { lat: 21.5433, lng: 39.1728 };

describe("WR-44 — حسابُ الخريطة", () => {
  it("الإسقاطُ وعكسُه يُعيدانِ النقطةَ نفسَها", () => {
    for (const zoom of [11, 16, 19]) {
      const back = unproject(project(JEDDAH, zoom), zoom);
      expect(back.lat).toBeCloseTo(JEDDAH.lat, 9);
      expect(back.lng).toBeCloseTo(JEDDAH.lng, 9);
    }
  });

  it("سحبُ الخريطةِ يميناً يُحرِّكُ المركزَ غرباً، وسحبُها لأسفلَ يُحرِّكُه شمالاً", () => {
    const moved = panCenter(JEDDAH, 16, 100, 100);
    expect(moved.lng).toBeLessThan(JEDDAH.lng);
    expect(moved.lat).toBeGreaterThan(JEDDAH.lat);
    expect(panCenter(JEDDAH, 16, 0, 0).lat).toBeCloseTo(JEDDAH.lat, 9);
  });

  it("البلاطاتُ تُغطّي الإطارَ كاملاً وعناوينُها من القالب", () => {
    const tiles = tilesFor(JEDDAH, 16, 340, 288, "t/{z}/{x}/{y}");
    expect(tiles.length).toBeGreaterThanOrEqual(4);
    expect(tiles.length).toBeLessThanOrEqual(9);
    for (const tile of tiles) {
      expect(tile.url).toMatch(/^t\/16\/\d+\/\d+$/);
      expect(tile.left).toBeLessThan(340);
      expect(tile.left + 256).toBeGreaterThan(0);
      expect(tile.top).toBeLessThan(288);
      expect(tile.top + 256).toBeGreaterThan(0);
    }
  });

  it("التقريبُ محصورٌ، والمدنُ الخمسُ لها مراكز، والمجهولةُ تعودُ إلى جدّة", () => {
    expect(clampZoom(3)).toBe(MAP_MIN_ZOOM);
    expect(clampZoom(40)).toBe(MAP_MAX_ZOOM);
    expect(Object.keys(CITY_MAP_CENTERS).sort()).toEqual(["JED", "MED", "MKK", "RUH", "TIF"]);
    expect(cityMapCenter("XYZ")).toEqual(cityMapCenter("JED"));
    expect(cityMapCenter(null)).toEqual(cityMapCenter("JED"));
    expect(roundPoint({ lat: 21.12345678, lng: 39.98765432 })).toEqual({
      lat: 21.123457,
      lng: 39.987654,
    });
  });
});

describe("WR-44 — حكمُ الخطوةِ التالية", () => {
  const base = {
    mapOpen: false,
    searchable: false,
    searchKind: "idle" as const,
    resultCount: 0,
    pickKind: "none" as const,
    blocker: "none" as const,
  };

  it("الشاشةُ الفارغةُ تشيرُ إلى حقلِ البحث", () => {
    expect(destinationGuideStep(base)).toBe("typeHere");
  });

  it("نتائجُ ⇐ اخترْ منها، ولا نتيجةَ ⇐ الخريطة، والبحثُ الجاري ⇐ لا سهم", () => {
    expect(
      destinationGuideStep({ ...base, searchable: true, searchKind: "ready", resultCount: 3 }),
    ).toBe("pickResult");
    expect(
      destinationGuideStep({ ...base, searchable: true, searchKind: "ready", resultCount: 0 }),
    ).toBe("useMap");
    expect(destinationGuideStep({ ...base, searchable: true, searchKind: "searching" })).toBeNull();
  });

  it("مكانٌ مقبولٌ ⇐ زرُّ التأكيد، وقراءةٌ خشنةٌ ⇐ الإقرارُ أوّلاً، والخريطةُ المفتوحةُ ⇐ سهمُها", () => {
    expect(destinationGuideStep({ ...base, pickKind: "accepted" })).toBe("confirm");
    expect(
      destinationGuideStep({
        ...base,
        pickKind: "accepted",
        blocker: "ack",
      }),
    ).toBe("ack");
    expect(destinationGuideStep({ ...base, pickKind: "accepted", blocker: "other" })).toBeNull();
    expect(destinationGuideStep({ ...base, pickKind: "resolving" })).toBeNull();
    expect(destinationGuideStep({ ...base, mapOpen: true })).toBeNull();
  });

  it("الرئيسيّةُ: الحقلُ ثمَّ «التالي»؛ والطلبُ: الالتقاطُ ثمَّ المبلغُ ثمَّ الإرسال", () => {
    expect(homeGuideStep({ submittable: false })).toBe("type");
    expect(homeGuideStep({ submittable: true })).toBe("go");
    const quote = {
      serviceChosen: true,
      pickupChosen: false,
      offerRequired: true,
      offerText: "",
      canRequest: true,
    };
    expect(quoteGuideStep(quote)).toBe("pickup");
    expect(quoteGuideStep({ ...quote, pickupChosen: true })).toBe("offer");
    expect(quoteGuideStep({ ...quote, pickupChosen: true, offerText: "25" })).toBe("submit");
    expect(quoteGuideStep({ ...quote, pickupChosen: true, offerRequired: false })).toBe("submit");
    expect(quoteGuideStep({ ...quote, canRequest: false })).toBeNull();
    expect(quoteGuideStep({ ...quote, serviceChosen: false })).toBeNull();
  });
});

describe("WR-44 — رسمُ السهمِ والخريطة", () => {
  it("السهمُ النشطُ يرسمُ النصَّ والسهمَ قبلَ الهدف، وغيرُ النشطِ يرسمُ الهدفَ وحدَه", () => {
    const on = renderToStaticMarkup(
      <GuideArrow active label="اضغط هنا">
        <button type="button">زر</button>
      </GuideArrow>,
    );
    expect(on).toContain("guide--on");
    expect(on).toContain("guide__arrow");
    expect(on.indexOf("اضغط هنا")).toBeLessThan(on.indexOf("<button"));
    const off = renderToStaticMarkup(
      <GuideArrow active={false} label="اضغط هنا">
        <button type="button">زر</button>
      </GuideArrow>,
    );
    expect(off).not.toContain("guide__cue");
    expect(off).toContain("<button");
  });

  it("الشاشةُ الفارغةُ تشيرُ إلى حقلِ البحثِ وتعرضُ «حدِّد على الخريطة»", () => {
    const html = renderToStaticMarkup(
      <DestinationScreen initialLanguage="ar" mapCityCode={async () => "RUH"} />,
    );
    expect(html).toContain(ar["rider.destination.guide.typeHere"]);
    // `WR-51` — نصُّ زرِّ الخريطةِ بحسبِ الغرض: «حدد مكاناً على الخريطة» للوجهة.
    expect(html).toContain(ar["rider.place.locate.destination.map"]);
    expect(html.indexOf(ar["rider.destination.guide.typeHere"])).toBeLessThan(
      html.indexOf('id="rd-query"'),
    );
  });

  it("الخريطةُ ترسمُ البلاطَ والدبّوسَ وزرَّ الاعتمادِ ونسبةَ OpenStreetMap", () => {
    const html = renderToStaticMarkup(
      <MapPinPicker
        center={JEDDAH}
        t={(key) => (ar as Record<string, string>)[key] ?? key}
        onPick={() => undefined}
        onCancel={() => undefined}
        tileTemplate="tile/{z}/{x}/{y}"
      />,
    );
    expect(html).toContain('src="tile/16/');
    expect(html).toContain("mp__pin");
    expect(html).toContain(ar["rider.place.map.use"]);
    expect(html).toContain("OpenStreetMap");
  });

  it("النقطةُ المختارةُ على الخريطةِ تُصادَقُ بمصدرِ MAP_PIN كأيِّ نقطةٍ", () => {
    const source = readFileSync(new URL("./DestinationScreen.tsx", import.meta.url), "utf8");
    const at = source.indexOf("const pickOnMap");
    expect(at).toBeGreaterThan(-1);
    const body = source.slice(at, at + 600);
    expect(body).toContain("resolvePoint(");
    expect(body).toContain('source: "MAP_PIN"');
  });

  it("نصوصُ السهمِ والخريطةِ في اللغاتِ الثلاث", () => {
    const keys = [
      "rider.guide.next",
      "rider.home.guide.type",
      "rider.home.guide.typeDelivery",
      "rider.home.guide.go",
      "rider.destination.guide.typeHere",
      "rider.destination.guide.pickResult",
      "rider.destination.guide.useMap",
      "rider.destination.guide.ack",
      "rider.destination.guide.confirm",
      "rider.place.map.open",
      "rider.place.map.prompt",
      "rider.place.map.use",
      "rider.place.map.cancel",
      "rider.place.map.guide",
      "rider.place.map.credit",
      "rider.quote.guide.pickup",
      "rider.quote.guide.offer",
      "rider.quote.guide.submit",
      "rider.quote.guide.prepay",
    ];
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      for (const key of keys) expect((dict[key] ?? "").length).toBeGreaterThan(0);
      expect(dict["rider.destination.guide.confirm"]).toContain("{action}");
      expect(dict["rider.place.map.credit"]).toContain("OpenStreetMap");
    }
  });
});
