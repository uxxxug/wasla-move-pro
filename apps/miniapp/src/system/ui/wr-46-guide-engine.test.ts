/**
 * الغرض: محرّكُ الإرشادِ في `WR-46` — حكمُ اتّجاهِ السهمِ من موضعِ الهدفِ الحقيقيّ، وموضعُ فقاعةِ
 *   الجولة، وتقدّمُ المستخدمِ المحفوظ (مرّةً · ثلاثُ مرّات · لكلِّ جلسة).
 * الحالة: اختبار فعلي (دوالُّ نقيّة؛ والمتصفّحُ الحقيقيُّ في حزمةِ Playwright خارجَ المستودع).
 * ينتمي إلى: apps/miniapp/src/system/ui
 */

import { beforeEach, describe, expect, it } from "bun:test";
import {
  classifyGuideTarget,
  type GuideBox,
  intersectBoxes,
  placeGuideBubble,
  showsJump,
} from "./guide-direction.ts";
import {
  bumpGuideCount,
  claimGuideSession,
  createGuideProgressStore,
  EMPTY_GUIDE_PROGRESS,
  type GuideProgressPort,
  guideCount,
  hasSeenGuide,
  markGuideSeen,
  parseGuideProgress,
  resetGuideSessionForTest,
  serializeGuideProgress,
} from "./guide-progress.ts";

const BAND: GuideBox = { top: 0, bottom: 640 };
const both = { canScrollDown: true, canScrollUp: true };

describe("WR-46 — اتّجاهُ السهمِ يتبعُ الهدفَ الحقيقيّ", () => {
  it("الهدفُ تحتَ الشاشة ⇒ سهمٌ نازل", () => {
    expect(classifyGuideTarget({ target: { top: 900, bottom: 948 }, band: BAND, ...both })).toBe(
      "below",
    );
  });

  it("الهدفُ فوقَ الشاشة (تجاوزَه التمرير) ⇒ سهمٌ صاعد", () => {
    expect(classifyGuideTarget({ target: { top: -300, bottom: -252 }, band: BAND, ...both })).toBe(
      "above",
    );
  });

  it("الهدفُ ظاهر ⇒ يتوقّفُ السهمُ ويبقى الإبراز", () => {
    const d = classifyGuideTarget({ target: { top: 200, bottom: 248 }, band: BAND, ...both });
    expect(d).toBe("visible");
    expect(showsJump(d)).toBe(false);
  });

  it("ظاهرٌ جزئيّاً بأقلَّ من النصف ⇒ ما زالَ تحتَ", () => {
    expect(classifyGuideTarget({ target: { top: 620, bottom: 668 }, band: BAND, ...both })).toBe(
      "below",
    );
    expect(classifyGuideTarget({ target: { top: 600, bottom: 648 }, band: BAND, ...both })).toBe(
      "visible",
    );
  });

  it("خلفَ شريطِ التبويبِ اللاصق ⇒ ليسَ ظاهراً (المساحةُ تُقلَّصُ بالحاجز)", () => {
    const band = { top: 0, bottom: 560 }; // الشريطُ يبدأ عندَ 560
    expect(classifyGuideTarget({ target: { top: 570, bottom: 618 }, band, ...both })).toBe("below");
  });

  it("هدفٌ أطولُ من الشاشةِ يُعَدُّ ظاهراً إن ملأَ نصفَها", () => {
    expect(classifyGuideTarget({ target: { top: -100, bottom: 1400 }, band: BAND, ...both })).toBe(
      "visible",
    );
  });

  it("غائبٌ أو بلا ارتفاع ⇒ لا سهمَ إلى فراغ", () => {
    expect(classifyGuideTarget({ target: null, band: BAND, ...both })).toBe("missing");
    expect(classifyGuideTarget({ target: { top: 50, bottom: 50 }, band: BAND, ...both })).toBe(
      "missing",
    );
    expect(showsJump("missing")).toBe(false);
  });

  it("آخرُ الصفحة: تحتَ ولا تمريرَ بعد ⇒ يتوقّف (end)", () => {
    const d = classifyGuideTarget({
      target: { top: 900, bottom: 948 },
      band: BAND,
      canScrollDown: false,
      canScrollUp: true,
    });
    expect(d).toBe("end");
    expect(showsJump(d)).toBe(false);
  });

  it("الحاوي الداخليُّ يقصُّ المساحة: ظاهرٌ في الشاشةِ ومخفيٌّ في الحاوي ⇒ تحت", () => {
    const band = intersectBoxes([BAND, { top: 100, bottom: 300 }]);
    expect(band).toEqual({ top: 100, bottom: 300 });
    expect(classifyGuideTarget({ target: { top: 420, bottom: 460 }, band, ...both })).toBe("below");
  });

  it("تقاطعٌ فارغٌ لا يُنتجُ مساحةً سالبة", () => {
    const band = intersectBoxes([
      { top: 0, bottom: 100 },
      { top: 200, bottom: 300 },
    ]);
    expect(band.bottom).toBe(band.top);
  });
});

describe("WR-46 — فقاعةُ الجولةِ لا تُغطّي الهدفَ ولا ما يجبُ أن يبقى ظاهراً", () => {
  it("تحتَ الهدفِ حينَ يتّسع", () => {
    const p = placeGuideBubble({
      target: { top: 100, bottom: 150 },
      bubbleHeight: 120,
      band: BAND,
      avoid: [],
    });
    expect(p.side).toBe("below");
    expect(p.top).toBeGreaterThanOrEqual(150);
  });

  it("فوقَه حينَ يضيقُ ما تحتَه", () => {
    const p = placeGuideBubble({
      target: { top: 560, bottom: 610 },
      bubbleHeight: 120,
      band: BAND,
      avoid: [],
    });
    expect(p.side).toBe("above");
    expect(p.top + 120).toBeLessThanOrEqual(560);
  });

  it("يتجنّبُ أزرارَ القبولِ والرفض (`data-tour-avoid`)", () => {
    const p = placeGuideBubble({
      target: { top: 300, bottom: 340 },
      bubbleHeight: 100,
      band: BAND,
      avoid: [{ top: 350, bottom: 470 }],
    });
    expect(p.side).toBe("above");
  });

  it("تبقى داخلَ الشاشةِ دائماً", () => {
    const p = placeGuideBubble({
      target: { top: 0, bottom: 620 },
      bubbleHeight: 120,
      band: BAND,
      avoid: [],
    });
    expect(p.top).toBeGreaterThanOrEqual(0);
    expect(p.top + 120).toBeLessThanOrEqual(640);
  });
});

describe("WR-46 — تقدّمُ الإرشادِ لكلِّ مستخدم", () => {
  beforeEach(() => resetGuideSessionForTest());

  it("قراءةٌ متسامحة: التالفُ فراغٌ والغريبُ يُسقَط", () => {
    expect(parseGuideProgress(null)).toEqual(EMPTY_GUIDE_PROGRESS);
    expect(parseGuideProgress("{bad")).toEqual(EMPTY_GUIDE_PROGRESS);
    const p = parseGuideProgress(
      JSON.stringify({
        seen: ["tour-driver-earn", 5, "BAD ID"],
        counts: { "tour-driver-availability": 2, x: -1 },
      }),
    );
    expect(p.seen).toEqual(["tour-driver-earn"]);
    expect(p.counts).toEqual({ "tour-driver-availability": 2 });
  });

  it("رآها مرّةً تبقى مرّة، والعدُّ يزيد، والتسلسلُ ذهابٌ وإياب", () => {
    let p = markGuideSeen(EMPTY_GUIDE_PROGRESS, "tour-driver-earn");
    expect(markGuideSeen(p, "tour-driver-earn")).toBe(p);
    p = bumpGuideCount(bumpGuideCount(p, "tour-driver-availability"), "tour-driver-availability");
    expect(hasSeenGuide(p, "tour-driver-earn")).toBe(true);
    expect(guideCount(p, "tour-driver-availability")).toBe(2);
    expect(parseGuideProgress(serializeGuideProgress(p))).toEqual(p);
  });

  it("الجلسةُ تُطالَبُ مرّةً لكلِّ تحميل", () => {
    expect(claimGuideSession("tour-driver-availability")).toBe(true);
    expect(claimGuideSession("tour-driver-availability")).toBe(false);
    resetGuideSessionForTest();
    expect(claimGuideSession("tour-driver-availability")).toBe(true);
  });

  it("المخزنُ: قراءةٌ واحدة، وتعديلاتٌ متزامنةٌ لا يضيعُ منها عدّ، والمحفوظُ يُقرأُ بعدَ إعادةِ الفتح", async () => {
    let saved: string | null = null;
    let reads = 0;
    const port: GuideProgressPort = {
      read: async () => {
        reads += 1;
        return saved;
      },
      write: async (value) => {
        saved = value;
        return true;
      },
    };
    const store = createGuideProgressStore(port);
    await Promise.all([
      store.update((p) => bumpGuideCount(p, "tour-driver-availability")),
      store.update((p) => bumpGuideCount(p, "tour-driver-availability")),
      store.update((p) => markGuideSeen(p, "tour-driver-earn")),
    ]);
    expect(reads).toBe(1);
    const reopened = await createGuideProgressStore(port).load();
    expect(guideCount(reopened, "tour-driver-availability")).toBe(2);
    expect(hasSeenGuide(reopened, "tour-driver-earn")).toBe(true);
  });

  it("مخزنٌ متعذّرٌ لا يرمي — الإرشادُ زخرفةٌ لا شرط", async () => {
    const store = createGuideProgressStore({
      read: async () => {
        throw new Error("down");
      },
      write: async () => {
        throw new Error("down");
      },
    });
    expect(await store.load()).toEqual(EMPTY_GUIDE_PROGRESS);
    const after = await store.update((p) => markGuideSeen(p, "tour-driver-earn"));
    expect(hasSeenGuide(after, "tour-driver-earn")).toBe(true);
  });
});
