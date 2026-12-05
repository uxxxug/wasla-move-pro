/**
 * الغرض: `WR-51` (ADR 0313) — اختباراتُ توجيهِ «تدفّق طلب المشوار»: لا قراءةَ للموقعِ إلّا بطلبٍ صريح،
 *   وترتيبُ خياراتِ الانطلاقِ غيرُ ترتيبِ الوجهة، والإحداثيّاتُ موسومةٌ في التفاصيلِ التقنيّة، وملخّصٌ
 *   قبلَ الإرسال، وضغطةٌ مزدوجةٌ لا تُنشئُ طلبَين، وعنوانُ انتظارٍ صادق، ورقمٌ مرجعيّ، وإلغاءٌ بخطوتَين،
 *   وموعدٌ مجدولٌ بتاريخِه، وإرشادٌ للمستخدمِ الجديدِ وحدَه، وإقرارُ السائقِ بالأجرةِ قبلَ البدء.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { navigationUrlFor } from "../../../../../packages/domain/places/place-open-url.ts";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json" with { type: "json" };
import en from "../../../../../packages/shared/i18n/miniapp/en.json" with { type: "json" };
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json" with { type: "json" };
import { fareAgreementRequired } from "../driver/job/job-view.ts";
import { DestinationScreen } from "./destination/DestinationScreen.tsx";
import { locateActions, pointDetailsText } from "./destination/destination-view.ts";
import { RequestForm, type RequestFormModel } from "./quote/QuoteScreen.tsx";
import { lastScheduleDateValue, localDateValue, pickupAtOn } from "./quote/quote-view.ts";
import { judgeRequestForm, requestSummaryLines } from "./quote/request-form.ts";
import { RIDER_FLOW_GUIDE, riderGuidesEnabled } from "./rider-guide-policy.ts";
import {
  lastUpdateText,
  orderReference,
  searchHeadlineKey,
  secondsSinceReading,
} from "./search/search-view.ts";

const AR = ar as Record<string, string>;
const t = (key: string) => AR[key] ?? key;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const DEST_SCREEN = read("./destination/DestinationScreen.tsx");
const QUOTE = read("./quote/QuoteScreen.tsx");
const SEARCH = read("./search/SearchScreen.tsx");
const ACTIVE = read("./active/ActiveRideScreen.tsx");
const ROOT = read("./RiderRoot.tsx");
const JOB = read("../driver/job/JobScreen.tsx");
const ICONS = read("../../system/ui/icons.tsx");
const GUIDE = read("../../system/ui/GuideArrow.tsx");

describe("WR-51 §1 — لا قراءةَ للموقعِ إلّا بطلبٍ صريح", () => {
  for (const purpose of ["destination", "pickup", "deliveryPickup", "deliveryDropoff"] as const) {
    it(`${purpose}: التركيبُ لا يقرأُ الموقعَ ولا يطلبُ إذنَه`, () => {
      let reads = 0;
      renderToStaticMarkup(
        <DestinationScreen
          initialLanguage="ar"
          purpose={purpose}
          readDeviceLocation={async () => {
            reads += 1;
            return { ok: false, reason: "denied" } as never;
          }}
        />,
      );
      expect(reads).toBe(0);
    });
  }

  it("حارسُ المصدر: لا `autoLocate` ولا تأثيرَ يقرأُ عندَ التركيب", () => {
    expect(DEST_SCREEN).not.toContain("autoLocate");
    expect(QUOTE).not.toContain("autoLocate");
    expect(DEST_SCREEN).not.toContain("}, [pickMyLocation]);");
  });

  it("الرفضُ يعرضُ البديلَين (الخريطةُ والبحثُ بالاسم) ولا يُعيدُ السؤال", () => {
    expect(DEST_SCREEN).toContain('t("rider.place.locate.alternatives")');
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      expect((dict["rider.place.locate.alternatives"] ?? "").length).toBeGreaterThan(0);
    }
  });
});

describe("WR-51 §2 — ترتيبُ الخيارِ بحسبِ الغرض، لا يُنقَلُ آليّاً", () => {
  it("الانطلاقُ والاستلام: «استخدم موقعي الحالي» أوّلاً؛ الوجهةُ والتسليم: الخريطةُ أوّلاً", () => {
    expect(locateActions("pickup").order).toEqual(["device", "map"]);
    expect(locateActions("deliveryPickup").order).toEqual(["device", "map"]);
    expect(locateActions("destination").order).toEqual(["map", "device"]);
    expect(locateActions("deliveryDropoff").order).toEqual(["map", "device"]);
  });

  it("النصوصُ حرفَ التوجيه", () => {
    expect(t(locateActions("pickup").deviceKey)).toBe("استخدم موقعي الحالي");
    expect(t(locateActions("pickup").mapKey)).toBe("حدد مكان الالتقاط على الخريطة");
    expect(t(locateActions("destination").mapKey)).toBe("حدد مكاناً على الخريطة");
    expect(t(locateActions("destination").deviceKey)).toBe("استخدم موقعي الحالي");
  });

  it("الشاشةُ ترسمُ الترتيبَ نفسَه (DOM)", () => {
    const html = (purpose: "pickup" | "destination") =>
      renderToStaticMarkup(<DestinationScreen initialLanguage="ar" purpose={purpose} />);
    const pickup = html("pickup");
    expect(pickup).toContain('data-locate-order="device,map"');
    expect(pickup.indexOf(t("rider.place.locate.pickup.device"))).toBeLessThan(
      pickup.indexOf(t("rider.place.locate.pickup.map")),
    );
    const dest = html("destination");
    expect(dest).toContain('data-locate-order="map,device"');
    expect(dest.indexOf(t("rider.place.locate.destination.map"))).toBeLessThan(
      dest.indexOf(t("rider.place.locate.destination.device")),
    );
  });
});

describe("WR-51 §3 — الإحداثيّاتُ موسومةٌ، وترتيبُ lat/lng من النموذجِ إلى السائق", () => {
  it("«خط العرض» قبلَ «خط الطول» وبقيمةِ كلٍّ منهما", () => {
    const line = pointDetailsText(t, 21.54321, 39.17289);
    expect(line).toBe("خط العرض: 21.54321 · خط الطول: 39.17289");
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      const tpl = dict["rider.place.tech.point"] ?? "";
      expect(tpl.indexOf("{lat}")).toBeGreaterThan(-1);
      expect(tpl.indexOf("{lat}")).toBeLessThan(tpl.indexOf("{lng}"));
    }
  });

  it("الالتقاطُ (21.5, 39.1) ⇒ originLat=21.5 في النيّة، وq=21.5,39.1 في رابطِ ملاحةِ السائق", () => {
    const verdict = judgeRequestForm({
      service: "transport",
      origin: { lat: 21.5, lng: 39.1 },
      destination: { lat: 21.6, lng: 39.2, label: "x", userLabel: "x", place: null },
      pickup: { label: "p", place: null },
      notes: "",
      offerMode: "open",
      offerText: "",
      pickupMode: "now",
      pickupClock: "",
      idempotencyKey: () => "k",
    });
    if (!verdict.ok) throw new Error("حكمٌ فاشل");
    expect(verdict.intent.originLat).toBe(21.5);
    expect(verdict.intent.originLng).toBe(39.1);
    expect(verdict.intent.destinationLat).toBe(21.6);
    expect(verdict.intent.destinationLng).toBe(39.2);
    expect(
      navigationUrlFor({ latitude: verdict.intent.originLat, longitude: verdict.intent.originLng }),
    ).toBe("https://maps.google.com/?q=21.5,39.1");
  });
});

const PICKUP = { label: "البيت", lat: 24.5, lng: 39.58, cityCode: "MED" };
const DESTINATION = { label: "الحرم", lat: 24.467, lng: 39.611 };
const RESPONSE = {
  ok: true,
  accepted: true,
  city: { code: "MED", nameAr: "المدينة المنورة", nameEn: "Madinah" },
  distance: { kind: "STRAIGHT_LINE", meters: 4200 },
  eta: { kind: "UNAVAILABLE", reason: "PROVIDER_DOWN" },
  services: [
    { service: "transport", available: true },
    { service: "delivery", available: true },
  ],
} as const;

function model(over: Partial<RequestFormModel> = {}): RequestFormModel {
  const noop = () => {};
  return {
    notes: "",
    setNotes: noop,
    pickupMode: "now",
    setPickupMode: noop,
    pickupClock: "",
    setPickupClock: noop,
    pickupError: false,
    setPickupError: noop,
    offerText: "",
    setOfferText: noop,
    offerError: null,
    setOfferError: noop,
    offerMode: "open",
    setOfferMode: noop,
    parcelError: null,
    setParcelError: noop,
    notesTooLong: false,
    setNotesTooLong: noop,
    pickedService: null,
    setPickedService: noop,
    ...over,
  };
}

type Node = { type?: unknown; props?: Record<string, unknown> } | null;
function find(node: unknown, className: string): Node {
  if (node === null || node === undefined || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, className);
      if (hit) return hit;
    }
    return null;
  }
  const n = node as { props?: Record<string, unknown> };
  if (n.props === undefined) return null;
  if (n.props.className === className) return n as Node;
  return find(n.props.children, className);
}

function formTree(onRequest: (intent: { idempotencyKey: string }) => void, over = {}) {
  return RequestForm({
    language: "ar",
    response: RESPONSE as never,
    origin: { lat: PICKUP.lat, lng: PICKUP.lng },
    destination: DESTINATION,
    service: "transport",
    pickup: PICKUP,
    onChangePickup: () => {},
    onEditDestination: () => {},
    onRequest: onRequest as never,
    form: model(over),
  });
}

describe("WR-51 §4 — ملخّصٌ قبلَ الإرسال، وضغطةٌ مزدوجةٌ لا تُنشئُ طلبَين", () => {
  it("الملخّصُ يذكرُ الانطلاقَ والوجهةَ والخدمةَ والسعرَ بالريالِ والملاحظةَ والوقت", () => {
    const lines = requestSummaryLines({
      t,
      pickupLabel: "البيت",
      destinationLabel: "الحرم",
      serviceLabel: "مشوار",
      offerMode: "fixed",
      offerText: "٤٠",
      notes: "  عند البوابة  ",
      pickupMode: "later",
      scheduledText: "الخميس 9:30 م",
    });
    expect(lines.map((l) => l.id)).toEqual([
      "pickup",
      "destination",
      "service",
      "price",
      "notes",
      "time",
    ]);
    const price = lines.find((l) => l.id === "price")?.value ?? "";
    expect(price).toContain("40");
    expect(price).toContain("ريال");
    expect(lines.find((l) => l.id === "notes")?.value).toBe("عند البوابة");
    expect(lines.find((l) => l.id === "time")?.value).toBe("الخميس 9:30 م");
  });

  it("«بدون سعر» يُقالُ اتفاقاً قبلَ البدء لا صفراً، والموعدُ الناقصُ لا يُقرأُ «الآن»", () => {
    const lines = requestSummaryLines({
      t,
      pickupLabel: null,
      destinationLabel: "الحرم",
      serviceLabel: null,
      offerMode: "open",
      offerText: "",
      notes: "",
      pickupMode: "later",
      scheduledText: null,
    });
    expect(lines.find((l) => l.id === "price")?.value).toBe(t("rider.quote.summary.priceOpen"));
    expect(lines.find((l) => l.id === "time")?.value).toBe(t("rider.quote.summary.timeMissing"));
    expect(lines.some((l) => l.id === "service")).toBe(false);
  });

  it("الملخّصُ مرسومٌ قبلَ زرِّ «تأكيد وإرسال الطلب»", () => {
    const html = renderToStaticMarkup(formTree(() => {}) as never);
    const summaryAt = html.indexOf('class="qt__summary"');
    expect(summaryAt).toBeGreaterThan(-1);
    expect(summaryAt).toBeLessThan(html.indexOf('class="qt__submit"'));
    expect(html).toContain(t("rider.quote.prepay.confirm"));
  });

  it("ضغطتانِ سريعتان ⇒ نيّةٌ واحدة؛ وإعادةُ المحاولةِ بالمفتاحِ نفسِه", () => {
    const sentRef = { current: false };
    let sending = false;
    const seen: string[] = [];
    let keys = 0;
    const tree = formTree((intent) => seen.push(intent.idempotencyKey), {
      sentRef,
      sending,
      setSending: (v: boolean) => {
        sending = v;
      },
      idempotencyKey: () => {
        keys += 1;
        return "ride:one";
      },
    });
    const onClick = find(tree, "qt__submit")?.props?.onClick as () => void;
    onClick();
    onClick();
    expect(seen).toEqual(["ride:one"]);
    expect(sending).toBe(true);
    expect(keys).toBe(1);
  });

  it("المركِّبُ يُثبِّتُ مفتاحاً واحداً للنموذج (`intentKey.current ??=`)", () => {
    expect(QUOTE).toContain("intentKey.current ??= newIdempotencyKey();");
  });

  it("في أثناءِ الإرسال: الزرُّ معطَّلٌ ويقولُ «جارٍ الإرسال»", () => {
    const html = renderToStaticMarkup(formTree(() => {}, { sending: true }) as never);
    expect(html).toContain(t("rider.quote.sending"));
    expect(html).toMatch(/class="qt__submit"[^>]*disabled|disabled[^>]*class="qt__submit"/);
  });
});

describe("WR-51 §5 — الموعدُ المجدولُ بتاريخِه", () => {
  // 10:00 بتوقيتِ الرياض — والاختبارُ لا يتبعُ منطقةَ الجهازِ الزمنيّة.
  const now = new Date(Date.UTC(2026, 10, 19, 7, 0, 0));
  it("تاريخٌ وساعةٌ صالحان ⇒ اللحظةُ نفسُها", () => {
    const iso = pickupAtOn("2026-11-20", "09:30", now);
    expect(iso).toBe("2026-11-20T06:30:00.000Z");
  });
  it("موعدٌ مضى ⇒ null (لا تدحرجَ صامتٌ إلى الغد)", () => {
    expect(pickupAtOn("2026-11-19", "09:00", now)).toBeNull();
  });
  it("أبعدُ من 14 يوماً ⇒ null، وآخرُ يومٍ مسموحٍ داخلَ النافذة", () => {
    expect(pickupAtOn("2026-12-10", "09:00", now)).toBeNull();
    expect(lastScheduleDateValue(now)).toBe("2026-12-02");
    expect(pickupAtOn("2026-12-02", "09:00", now)).not.toBeNull();
  });
  it("اليومُ يومُ الرياض: 22:30 بتوقيتِ غرينتش يومٌ تالٍ في الرياض", () => {
    expect(localDateValue(new Date(Date.UTC(2026, 10, 19, 22, 30)))).toBe("2026-11-20");
    expect(localDateValue(new Date(Date.UTC(2026, 10, 19, 20, 59)))).toBe("2026-11-19");
  });
  it("مشوَّهٌ ⇒ null", () => {
    expect(pickupAtOn("2026-02-30", "09:00", now)).toBeNull();
    expect(pickupAtOn("2026-11-20", "25:00", now)).toBeNull();
    expect(pickupAtOn("tomorrow", "09:00", now)).toBeNull();
    expect(localDateValue(now)).toBe("2026-11-19");
  });
});

describe("WR-51 §6 — حالةُ الطلبِ بصدق", () => {
  it("لا «يبحث عن سائق» قبلَ أن يبدأَ التوزيع", () => {
    expect(searchHeadlineKey(null)).toBe("rider.search.headline.registered");
    expect(searchHeadlineKey({ status: "searching", phase: "silent" })).toBe(
      "rider.search.headline.dispatching",
    );
    expect(searchHeadlineKey({ status: "searching", phase: "announced" })).toBe(
      "rider.search.headline.awaiting",
    );
    expect(searchHeadlineKey({ status: "searching", phase: "widened" })).toBe(
      "rider.search.headline.awaiting",
    );
    expect(searchHeadlineKey({ status: "searching", phase: "escalated" })).toBe(
      "rider.search.headline.escalated",
    );
    for (const key of [
      "rider.search.headline.registered",
      "rider.search.headline.dispatching",
      "rider.search.headline.awaiting",
      "rider.search.headline.escalated",
    ]) {
      for (const dict of [ar, en, ur] as Record<string, string>[]) {
        expect((dict[key] ?? "").length).toBeGreaterThan(0);
      }
    }
    expect(AR["rider.search.headline.registered"]).not.toContain("يبحث");
    expect(AR["rider.search.headline.dispatching"]).not.toContain("يبحث");
  });

  it("رقمٌ مرجعيٌّ من معرّفِ الخادمِ وحدَه", () => {
    expect(orderReference("3f2a9c1b-77de-4e00-9a1b-0c2d3e4f5a6b")).toBe("3F2A-9C1B");
    expect(orderReference("---")).toBeNull();
    expect(orderReference("ab")).toBe("AB");
  });

  it("«آخر تحديث» يتقدّمُ مع الزمن، ولا سالب", () => {
    expect(secondsSinceReading(10_000, 5_000)).toBe(0);
    expect(lastUpdateText(t, 0, 2_000)).toBe(t("rider.search.updated.justNow"));
    expect(lastUpdateText(t, 0, 42_000)).toContain("42");
    expect(lastUpdateText(t, 0, 185_000)).toContain("3");
  });

  it("عقربُ العرضِ `setTimeout` بلا شبكة؛ ولا `setInterval`؛ وانقطاعٌ يُبقي آخرَ حالة", () => {
    expect(SEARCH).toContain("setTimeout(() => setDrawTick((n) => n + 1), 1000)");
    expect(SEARCH).not.toMatch(/setInterval\(/);
    expect(SEARCH).toContain('t("rider.search.stale")');
    expect(SEARCH).toContain("data-headline={searchHeadlineKey(view)}");
  });

  it("الإلغاءُ بخطوتَين في الانتظارِ وفي الرحلة", () => {
    expect(SEARCH).toContain("cancelArmed ?");
    expect(SEARCH).toContain('t("rider.search.cancelConfirm.yes")');
    expect(ACTIVE).toContain("cancelArmed");
    expect(ACTIVE).toContain('"rider.active.cancelConfirm.body"');
    expect(AR["rider.search.cancel"] ?? AR["rider.active.cancel"]).toBeDefined();
  });
});

describe("WR-51 §7 — الإرشادُ والرئيسيّةُ والأيقونة", () => {
  it("الإرشادُ للمستخدمِ الجديدِ وحدَه، ولا يُرسَمُ قبلَ قراءةِ التقدُّم", () => {
    expect(riderGuidesEnabled(null)).toBe(false);
    expect(riderGuidesEnabled({ seen: [], counts: {} })).toBe(true);
    expect(riderGuidesEnabled({ seen: [RIDER_FLOW_GUIDE], counts: {} })).toBe(false);
  });

  it("لا شريطَ عائمٌ في الراكب، وزرُّ إخفاءٍ بجوارِ الإرشاد", () => {
    expect(GUIDE).toContain("policy.floating && showsJump(direction)");
    expect(GUIDE).toContain('className="guide__dismiss"');
    expect(read("./rider-guide-policy.ts")).toContain("floating: false");
  });

  it("الرئيسيّةُ بلا «حسابي» ولا «سجل رحلاتي» مكرَّرَين (في التبويبِ أصلاً)", () => {
    expect(ROOT).not.toContain("onOpenHistory={");
    expect(ROOT).not.toContain("onOpenAccount={");
  });

  it("أيقونةُ المشوارِ سيّارةٌ صغيرةٌ لا شاحنة", () => {
    const car = /\bcar:\s*"([^"]+)"/.exec(ICONS)?.[1] ?? "";
    expect(car.length).toBeGreaterThan(0);
    // شاحنةُ الأيقونةِ القديمةِ كانت صندوقاً قائماً (`v-` عموديٌّ طويلٌ في المقدّمة)؛ والسيّارةُ عجلتانِ
    // وسقفٌ مائل: دائرتانِ وخطٌّ منحنٍ للزجاج.
    expect(car.match(/a2 2 0 1 0 4 0/g)?.length).toBe(2);
  });
});

describe("WR-51 §8 — «بدون سعر» لا تبدأُ قبلَ اتفاقِ الطرفين", () => {
  it("حكمٌ نقيّ: المحدَّدُ لا يحتاجُ إقراراً؛ المقترَحُ والمفتوحُ والمجهولُ يحتاجونه عندَ «بدء الرحلة» وحدَه", () => {
    expect(fareAgreementRequired("START_RIDE", "fixed")).toBe(false);
    expect(fareAgreementRequired("START_RIDE", "open")).toBe(true);
    expect(fareAgreementRequired("START_RIDE", "suggested")).toBe(true);
    expect(fareAgreementRequired("START_RIDE", null)).toBe(true);
    expect(fareAgreementRequired("COMPLETE_RIDE", "open")).toBe(false);
    expect(fareAgreementRequired("MARK_ARRIVED" as never, "open")).toBe(false);
  });

  it("الزرُّ معطَّلٌ حتّى يُقِرَّ السائق، والإقرارُ لا يُحفَظ", () => {
    expect(JOB).toContain(
      'disabled={act.kind === "busy" || (job.fareAgreementRequired && !fareAgreed)}',
    );
    expect(JOB).toContain('t("driver.job.fareAgreement.confirm")');
    expect(JOB).toContain("const [fareAgreed, setFareAgreed] = useState(false);");
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      expect((dict["driver.job.fareAgreement.confirm"] ?? "").length).toBeGreaterThan(0);
      expect((dict["driver.job.fareAgreement.hint"] ?? "").length).toBeGreaterThan(0);
    }
  });

  it("والراكبُ يُقالُ له الشرطُ نفسُه في «بدون سعر»", () => {
    expect(AR["rider.quote.offerMode.openAgreement"]).toContain("الأجرة");
    expect(QUOTE).toContain('t("rider.quote.offerMode.openAgreement")');
  });
});

describe("WR-51 §9 — المصطلحاتُ الموحَّدة", () => {
  it("الأزرارُ بأسمائها في التوجيه", () => {
    expect(AR["rider.quote.prepay.confirm"]).toBe("تأكيد وإرسال الطلب");
    expect(Object.values(AR)).toContain("تأكيد الوجهة");
    expect(Object.values(AR)).toContain("تأكيد مكان الانطلاق");
    expect(Object.values(AR)).toContain("تحديث حالة الطلب");
    expect(Object.values(AR)).toContain("إلغاء الطلب");
  });

  it("لا «التالي» في تعليماتِ زرٍّ اسمُه «متابعة»", () => {
    expect(AR["rider.home.guide.go"]).toContain("متابعة");
    expect(AR["rider.home.guide.go"]).not.toContain("التالي");
  });
});

describe("WR-51 — ما كشفَه اختبارُ المتصفّحِ الحقيقيّ (E2E)", () => {
  it("رقمُ الطلبِ معزولُ الاتّجاهِ داخلَ الجملةِ العربيّة فلا تنقلبُ أجزاؤه", () => {
    expect(SEARCH).toContain('<bdi dir="ltr">{reference}</bdi>');
    expect(SEARCH).not.toContain('t("rider.search.reference").replace("{ref}", reference)');
    expect(AR["rider.search.reference"]?.split("{ref}").length).toBe(2);
  });

  it("عنوانُ الشاشةِ لا يدّعي البحثَ قبلَ بدءِ التوزيع", () => {
    expect(AR["rider.frame.search"]).not.toMatch(/يبحث|البحث/);
    expect(ROOT).toContain('title={t("rider.frame.search")}');
  });

  it("قراءةٌ عمرُها ثوانٍ قليلة تُقالُ «الآن» لا «قبل 0 ث»", () => {
    expect(AR["rider.place.fix.ageNow"]).toBe("التُقطت الآن");
    expect((en as Record<string, string>)["rider.place.fix.ageNow"]).toBeTruthy();
    expect((ur as Record<string, string>)["rider.place.fix.ageNow"]).toBeTruthy();
    expect(DEST_SCREEN).toContain("ageSeconds < 5");
  });
});

describe("WR-51 — نقطةٌ بلا اسمٍ لا يُدَّعى مصدرُها (E2E)", () => {
  it("الانطلاقُ من الموقعِ الحاليّ لا يوصَفُ «نقطة على الخريطة»", () => {
    expect(AR["rider.active.point.unlabeled"]).not.toContain("الخريطة");
    expect(ACTIVE).toContain('t("rider.active.point.unlabeled")');
  });
});

describe("WR-51 — رفضُ إذنِ المتصفّحِ لا يُنسَبُ إلى إصدارِ Telegram (E2E)", () => {
  it("رفضٌ في المتصفّح + مُضيفٌ عاجز ⇒ «لم يُسمح»، لا «إصدارك لا يتيح»", async () => {
    const { refusalAfterBrowser } = await import("./destination/device-fix.ts");
    const { locationRefusalKey, offersLocationSettings } = await import(
      "./destination/destination-view.ts"
    );
    for (const reason of ["unsupported-version", "missing-api", "no-telegram"]) {
      expect(refusalAfterBrowser(reason, true)).toBe("browser-declined");
      expect(refusalAfterBrowser(reason, false)).toBe(reason);
    }
    expect(refusalAfterBrowser("declined", true)).toBe("declined");
    expect(refusalAfterBrowser("failed", true)).toBe("failed");
    expect(locationRefusalKey("browser-declined")).toBe(
      "rider.destination.location.browserDeclined",
    );
    // لا زرَّ إعداداتٍ لِما قد لا يفتحُه المُضيف — والبدائلُ مذكورةٌ في النصّ.
    expect(offersLocationSettings("browser-declined")).toBe(false);
    expect(AR["rider.destination.location.browserDeclined"]).toContain("الخريطة");
    expect(AR["rider.destination.location.browserDeclined"]).not.toContain("إصدار");
  });

  it("رمزُ رفضِ المتصفّحِ يُبلَّغُ به ولا يُختلَقُ موقع", async () => {
    const { readBrowserFix } = await import("./destination/browser-fix.ts");
    const codes: number[] = [];
    const geo = {
      getCurrentPosition: (_ok: unknown, fail: (e: { code: number }) => void) => fail({ code: 1 }),
    };
    expect(await readBrowserFix(geo as never, (c) => codes.push(c))).toBeNull();
    expect(codes).toEqual([1]);
  });
});

describe("WR-51 — مصطلحاتُ التوصيلِ في نموذجِ الطلب (E2E)", () => {
  it("التوصيلُ يقولُ «التسليم» والمشوارُ يقولُ «الوجهة»", () => {
    expect(AR["rider.quote.dropoff.delivery"]).toBe("التسليم: {label}");
    expect(AR["rider.quote.destination"]).toBe("الوجهة: {label}");
    expect(QUOTE).toContain('service === "delivery" ? "rider.quote.dropoff.delivery"');
  });

  it("الإقرارُ بالتحقّقِ على الخريطةِ سطرٌ واحدٌ لا حقلٌ عموديّ", () => {
    expect(DEST_SCREEN).toContain('<label className="rd__check">');
    expect(read("../../styles/global.css")).toMatch(/\.rd__check \{[^}]*flex-direction: row/);
  });
});
