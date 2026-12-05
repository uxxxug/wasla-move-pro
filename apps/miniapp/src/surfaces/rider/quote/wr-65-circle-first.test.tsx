/**
 * الغرض: «اطلب من دائرتي أولًا» في الشاشة 06 (`WR-65` · ADR 0327): الخيارُ لا يُرسَمُ لراكبٍ بلا
 *   دوائرَ ولا عندَ العطل، والعددُ والمهلةُ كما قالهما الخادمُ حرفيًّا، وصفرٌ يُقالُ صراحةً ويُعطِّلُ
 *   الخيار، والمحلّلُ صارم، والجسمُ يحملُ `circleFirst` للنقلِ وحدَه ولا يحملُه التوصيلُ ولا الطلبُ
 *   العاديّ، والمفاتيحُ في اللغاتِ الثلاث.
 * الحالة: اختبار فعلي — رسمٌ ثابتٌ بلا DOM ولا شبكة.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/quote
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../../packages/shared/i18n/miniapp/ar.json" with { type: "json" };
import en from "../../../../../../packages/shared/i18n/miniapp/en.json" with { type: "json" };
import ur from "../../../../../../packages/shared/i18n/miniapp/ur.json" with { type: "json" };

import type { CircleFirstAvailability } from "./circle-first-api.ts";

const { CircleFirstOption } = await import("./CircleFirstOption.tsx");
const { parseCircleFirstAvailability } = await import("./circle-first-api.ts");
const { requestByService } = await import("../search/request-by-service.ts");

const SCREEN = readFileSync(new URL("./QuoteScreen.tsx", import.meta.url), "utf8");
const never = async () => null;

function draw(initial: CircleFirstAvailability | null, checked = false) {
  return renderToStaticMarkup(
    <CircleFirstOption
      language="ar"
      checked={checked}
      onChange={() => {}}
      read={never}
      initial={initial}
    />,
  );
}

describe("WR-65 — خيارُ الدائرةِ أولًا", () => {
  it("بلا دوائرَ أو عندَ العطلِ لا يُرسَمُ شيء", () => {
    expect(draw({ circles: 0, available: 0, windowSeconds: 20 })).toBe("");
    expect(draw(null)).toBe("");
  });

  it("العددُ والمهلةُ كما قالهما الخادمُ حرفيًّا", () => {
    const html = draw({ circles: 2, available: 3, windowSeconds: 20 }, true);
    expect(html).toContain(ar["rider.quote.circleFirst.title"]);
    expect(html).toContain("3 من سائقي دوائرك متاحون الآن");
    expect(html).toContain("20 ثانية");
    expect(html).toMatch(/name="qt-circle-first" checked/);
    expect(html).not.toContain("disabled");
  });

  it("صفرُ سائقٍ متاحٍ يُقالُ صراحةً ويُعطِّلُ الخيار", () => {
    const html = draw({ circles: 1, available: 0, windowSeconds: 20 }, true);
    expect(html).toContain(ar["rider.quote.circleFirst.none"]);
    expect(html).toMatch(/name="qt-circle-first" disabled/);
    expect(html).not.toMatch(/\bchecked\b/);
  });

  it("المحلّلُ صارم: لا ok أو عددٌ سالبٌ أو نصٌّ ⇒ null", () => {
    expect(
      parseCircleFirstAvailability({ ok: true, circles: 1, available: 2, windowSeconds: 20 }),
    ).toEqual({ circles: 1, available: 2, windowSeconds: 20 });
    expect(
      parseCircleFirstAvailability({ circles: 1, available: 2, windowSeconds: 20 }),
    ).toBeNull();
    expect(
      parseCircleFirstAvailability({ ok: true, circles: 1, available: -2, windowSeconds: 20 }),
    ).toBeNull();
    expect(
      parseCircleFirstAvailability({ ok: true, circles: "1", available: 2, windowSeconds: 20 }),
    ).toBeNull();
    expect(parseCircleFirstAvailability(null)).toBeNull();
  });

  it("الجسمُ يحملُ circleFirst للنقلِ وحدَه، ولا يحملُه التوصيلُ ولا الطلبُ العاديّ", async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = [];
    const record = async (path: string, init: Record<string, unknown>) => {
      sent.push({ path, body: init.body as Record<string, unknown> });
      return { ok: true, accepted: true, orderId: "o", createdAt: "x", reused: false };
    };
    const base = {
      idempotencyKey: "k-0123456789abcdef",
      originLat: 21.5,
      originLng: 39.2,
      destinationLat: 21.6,
      destinationLng: 39.3,
      notes: "",
      prepayWarningAck: "v1",
    };
    await requestByService({ ...base, service: "transport", circleFirst: true }, record);
    await requestByService({ ...base, service: "transport" }, record);
    await requestByService({ ...base, service: "delivery", circleFirst: true }, record);
    expect(sent.map((s) => [s.path, s.body.circleFirst])).toEqual([
      ["/v1/rides", true],
      ["/v1/rides", undefined],
      ["/v1/deliveries", undefined],
    ]);
  });

  it("الشاشةُ ترسمُ الخيارَ للنقلِ وحدَه وتُرسِلُ true حرفيًّا وحدَه", () => {
    expect(SCREEN).toContain('circleFirst !== undefined && chosen === "transport"');
    expect(SCREEN).toContain(
      'judged.ok && circleFirst?.checked === true && chosen === "transport"',
    );
  });

  it("المفاتيحُ الثلاثةُ في اللغاتِ الثلاث، وبالعناصرِ النائبةِ نفسِها", () => {
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      expect(dict["rider.quote.circleFirst.title"]?.length).toBeGreaterThan(0);
      expect(dict["rider.quote.circleFirst.none"]?.length).toBeGreaterThan(0);
      expect(dict["rider.quote.circleFirst.available"]).toContain("{count}");
      expect(dict["rider.quote.circleFirst.available"]).toContain("{seconds}");
    }
  });
});
