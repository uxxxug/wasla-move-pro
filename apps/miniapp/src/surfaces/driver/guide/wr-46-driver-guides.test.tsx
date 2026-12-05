/**
 * الغرض: تجربةُ السائقِ في `WR-46` — تبديلُ «اربح معنا» و«حصيلتي»، وتذكيرُ «متوفر» ثلاثَ مرّاتٍ،
 *   وإرشادُ أوّلِ عرضٍ لكلِّ نوع، وجولةُ التسويقِ برسائلَ جاهزةٍ لكلِّ جمهور، وأسهمُ التسجيل.
 * الحالة: اختبار فعلي (رسمٌ ساكنٌ ودوالُّ نقيّة؛ والسلوكُ في المتصفّحِ بحزمةِ Playwright).
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/guide
 */

import { beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MINIAPP_LANGUAGES,
  miniAppDictionary,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/index.ts";
import { ROOT_TABS } from "../../../shell/root-tabs.ts";
import { RootTabBar } from "../../../shell/ScreenFrame.tsx";
import {
  bumpGuideCount,
  claimGuideSession,
  EMPTY_GUIDE_PROGRESS,
  type GuideProgress,
  markGuideSeen,
  resetGuideSessionForTest,
} from "../../../system/ui/guide-progress.ts";
import { driverOnboardingNextStep } from "../../onboarding/onboarding-view.ts";
import { AccountScreen } from "../account/AccountScreen.tsx";
import { initialDriverFlow } from "../driver-flow.ts";
import {
  AVAILABILITY_REMINDER_LIMIT,
  availabilityReminderDue,
  DRIVER_GUIDE,
  earnGuideDue,
  earnTourSteps,
  offerGuideDue,
  offerGuideId,
  offerTourSteps,
  shareMessages,
} from "./driver-guides.ts";

const ar = miniAppTranslator("ar");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("WR-46 — «اربح معنا» في الشريطِ و«حصيلتي» في «حسابي»", () => {
  // WR-62 (ADR 0325 · الخيارُ A): التبويبُ الثالثُ صارَ «شبكتي»، و«اربح معنا» قسمٌ داخلَها بالشاشةِ نفسِها.
  it("التبويبُ الثالثُ «شبكتي» (وفيه «اربح معنا»)، والباقي على حاله", () => {
    expect(ROOT_TABS.driver).toEqual(["offers", "job", "network", "account"]);
    expect(ar("driver.tabs.network")).toBe("شبكتي");
    expect(ar("driver.tabs.earn")).toBe("اربح معنا");
  });

  it("الشريطُ يرسمُ «شبكتي» بأيقونةِ الأشخاص، ولا صنفَ «اربح معنا» الأخضرَ على أيِّ تبويب", () => {
    const html = renderToStaticMarkup(
      <RootTabBar
        surface="driver"
        label="nav"
        labels={{ offers: "a", job: "b", network: ar("driver.tabs.network"), account: "d" }}
        active="offers"
        onSelect={() => undefined}
      />,
    );
    const network = html.split("<button").find((b) => b.includes("شبكتي")) ?? "";
    expect(network).toContain("app-frame__tab-icon");
    expect(network).not.toContain("M12 21a9 9 0 1 0 0-18"); // لا دائرةَ عملةٍ على «شبكتي»
    expect(html).not.toContain("app-frame__tab--earn");
  });

  it("CSS: حاويةُ الأيقونةِ خضراءُ فاتحةٌ من رموزِ السمة (`--w-ok-soft` · `--w-glyph-ok`)", () => {
    const css = read("../../../styles/global.css");
    expect(css).toMatch(
      /\.app-frame__tab--earn \.app-frame__tab-icon \{\s*background: var\(--w-ok-soft\);\s*color: var\(--w-glyph-ok\)/,
    );
  });

  it("«حسابي» يعرضُ «حصيلتي» في موضعِ «إحالاتي» القديم — بلا نسخةٍ ثانية", () => {
    const html = renderToStaticMarkup(
      <AccountScreen
        language="ar"
        showTitle={false}
        onOpenDocuments={() => undefined}
        onOpenVehicle={() => undefined}
        onOpenSubscription={() => undefined}
        onOpenActivity={() => undefined}
      />,
    );
    expect(html).toContain(ar("driver.account.work.activity"));
    expect(html).not.toContain(ar("driver.account.work.referrals"));
    const order = ["documents", "vehicle", "subscription", "activity"].map((k) =>
      html.indexOf(ar(`driver.account.work.${k}`)),
    );
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("الروابطُ العميقةُ القديمةُ تصلُ: «referrals» ⇒ «شبكتي»، و«activity» ⇒ فوقَ «حسابي»", () => {
    expect(initialDriverFlow({ kind: "referrals" }).tab).toBe("network");
    expect(initialDriverFlow({ kind: "referrals" }).stack).toHaveLength(0);
    const activity = initialDriverFlow({ kind: "activity" });
    expect(activity.tab).toBe("account");
    expect(activity.stack.map((e) => e.screen.kind)).toEqual(["activity"]);
  });

  it("DriverRoot: شاشةٌ واحدةٌ لكلٍّ — الإحالاتُ في «شبكتي» والحصيلةُ في التدفّق", () => {
    const root = read("../DriverRoot.tsx");
    const network = read("../network/DriverNetworkScreen.tsx");
    expect(root.match(/<DriverNetworkScreen/g)?.length).toBe(1);
    expect(root.match(/<ReferralsScreen/g)?.length ?? 0).toBe(0);
    expect(network.match(/<ReferralsScreen/g)?.length).toBe(1);
    expect(root.match(/<ActivityScreen/g)?.length).toBe(1);
  });
});

describe("WR-46 — تذكيرُ «متوفر»: ثلاثُ جلساتٍ جديدةٍ على الأكثر", () => {
  beforeEach(() => resetGuideSessionForTest());

  it("خمسُ جلساتٍ لسائقٍ غيرِ متوفّرٍ ⇒ يظهرُ ثلاثاً بالضبط", () => {
    let progress: GuideProgress = EMPTY_GUIDE_PROGRESS;
    let shown = 0;
    for (let session = 0; session < 5; session += 1) {
      resetGuideSessionForTest(); // تحميلٌ جديد
      const newSession = claimGuideSession(DRIVER_GUIDE.availability);
      if (availabilityReminderDue({ progress, isAvailable: false, newSession })) {
        shown += 1;
        progress = bumpGuideCount(progress, DRIVER_GUIDE.availability);
      }
    }
    expect(shown).toBe(AVAILABILITY_REMINDER_LIMIT);
  });

  it("إعادةُ الرسمِ في الجلسةِ نفسِها لا تُعَدُّ جلسة", () => {
    expect(claimGuideSession(DRIVER_GUIDE.availability)).toBe(true);
    expect(
      availabilityReminderDue({
        progress: EMPTY_GUIDE_PROGRESS,
        isAvailable: false,
        newSession: claimGuideSession(DRIVER_GUIDE.availability),
      }),
    ).toBe(false);
  });

  it("السائقُ المتوفّرُ لا يُذكَّر", () => {
    expect(
      availabilityReminderDue({
        progress: EMPTY_GUIDE_PROGRESS,
        isAvailable: true,
        newSession: true,
      }),
    ).toBe(false);
  });

  it("النصُّ حرفيٌّ كما طُلب، وفي اللغاتِ الثلاث", () => {
    expect(ar("driver.guide.availability.text")).toBe(
      "فعّل حالة متوفر حتى يتمكن العملاء من إرسال الطلبات إليك.",
    );
    for (const language of MINIAPP_LANGUAGES) {
      expect(miniAppDictionary(language)["driver.guide.availability.text"]?.trim()).toBeTruthy();
    }
  });

  it("الشاشةُ: مرساةٌ على زرِّ التوفّرِ الحقيقيّ، والسهمُ لا ينادي `setAvailability`", () => {
    const src = read("../offers/OffersScreen.tsx");
    expect(src).toContain('data-tour="availability"');
    const tour = src.slice(src.indexOf("<GuideTour"), src.indexOf("/>", src.indexOf("<GuideTour")));
    expect(tour).toContain("!board.isAvailable");
    expect(tour).not.toContain("handleAvailability");
    expect(tour).not.toContain("setAvailability");
  });
});

describe("WR-46 — إرشادُ أوّلِ عرض (مشوار · توصيل) مرّةً لكلِّ نوع", () => {
  it("كلُّ نوعٍ مستقلّ", () => {
    const seenRide = markGuideSeen(EMPTY_GUIDE_PROGRESS, offerGuideId("transport"));
    expect(offerGuideDue(seenRide, "transport")).toBe(false);
    expect(offerGuideDue(seenRide, "delivery")).toBe(true);
  });

  it("يشرحُ التفاصيلَ والمواقعَ والقبولَ والرفضَ وما بعدَه — بنصِّ كلِّ نوع", () => {
    const ride = offerTourSteps(ar, "transport", { canAccept: true });
    const parcel = offerTourSteps(ar, "delivery", { canAccept: true });
    expect(ride.map((s) => s.target)).toEqual([
      "offer-request",
      "offer-places",
      "offer-distance",
      "offer-accept",
      "offer-reject",
      "offer-actions",
    ]);
    expect(ride[1]?.text).not.toBe(parcel[1]?.text);
    expect(ride[5]?.text).not.toBe(parcel[5]?.text);
  });

  it("عرضٌ لا يُقبَلُ الآن ⇒ لا خطوةَ تُشيرُ إلى زرٍّ غائب", () => {
    const steps = offerTourSteps(ar, "transport", { canAccept: false });
    expect(steps.some((s) => s.target === "offer-accept")).toBe(false);
  });

  it("الشاشةُ: المراسي حقيقيّة، والأزرارُ لا تُغطّى، والجولةُ لا تقبلُ عن السائق", () => {
    const src = read("../offers/OfferDetailScreen.tsx");
    for (const anchor of ["offer-request", "offer-places", "offer-distance"]) {
      expect(src).toContain(`tour="${anchor}"`);
    }
    for (const anchor of ["offer-accept", "offer-reject", "offer-actions"]) {
      expect(src).toContain(`data-tour="${anchor}"`);
    }
    expect(src).toContain("data-tour-avoid");
    const tour = src.slice(src.indexOf("<GuideTour"), src.indexOf("/>", src.indexOf("<GuideTour")));
    expect(tour).not.toContain("handleAccept");
  });
});

describe("WR-46 — «اربح معنا»: أيُّ رابطٍ لمن", () => {
  const links = {
    driverDirect: "https://t.me/ODD_D_BOT?start=ref_ABC123",
    customerDirect: "https://t.me/ODD_R_BOT?start=ref_ABC123",
  };

  it("رسالةُ السائقِ برابطِ بوتِ السائقين، ورسالةُ العميلِ برابطِ بوتِ العملاء", () => {
    const [driver, customer] = shareMessages(ar, links);
    expect(driver?.audience).toBe("driver");
    expect(driver?.text).toContain(links.driverDirect);
    expect(driver?.text).not.toContain(links.customerDirect);
    expect(customer?.text).toContain(links.customerDirect);
    expect(customer?.text).not.toContain(links.driverDirect);
    expect(driver?.shareUrl).toContain(encodeURIComponent(links.driverDirect));
    expect(driver?.shareUrl?.startsWith("https://t.me/share/url?url=")).toBe(true);
    expect(customer?.shareUrl?.startsWith("https://t.me/share/url?url=")).toBe(true);
    // رابطٌ تالفٌ ⇒ لا رابطَ مشاركة، والنسخُ يبقى
    expect(shareMessages(ar, { driverDirect: "", customerDirect: "x" })[0]?.shareUrl).toBeNull();
  });

  it("الجولةُ تشرحُ الرابطَ المباشرَ لكلِّ جمهورٍ والموحّدَ والرسائلَ الجاهزة — مرّةً تلقائيّاً", () => {
    const targets = earnTourSteps(ar).map((s) => s.target);
    expect(targets).toContain("earn-link-driverDirect");
    expect(targets).toContain("earn-link-customerDirect");
    expect(targets).toContain("earn-link-unified");
    expect(targets).toContain("earn-share");
    expect(earnGuideDue(EMPTY_GUIDE_PROGRESS)).toBe(true);
    expect(earnGuideDue(markGuideSeen(EMPTY_GUIDE_PROGRESS, DRIVER_GUIDE.earn))).toBe(false);
  });

  it("الشاشةُ تحملُ المراسي وتحفظُ محتواها كلَّه (الرمز، الروابط، الأرقام، الدفتر، القوائم)", () => {
    const src = read("../referrals/ReferralsScreen.tsx");
    for (const anchor of ["earn-code", "earn-share", "earn-stats", "earn-ledger"]) {
      expect(src).toContain(`data-tour="${anchor}"`);
    }
    // biome-ignore lint/suspicious/noTemplateCurlyInString: نبحثُ عن نصِّ JSX الحرفيّ في الملفّ المصدر
    expect(src).toContain("data-tour={`earn-link-${link.key}`}");
    for (const kept of ["dref__code", "dref__links", "dref__stats", "dref__ledger", "dref__list"]) {
      expect(src).toContain(kept);
    }
    expect(src).toContain('t("driver.guide.earn.help")');
  });

  it("نصوصُ الجولةِ والرسائلِ في اللغاتِ الثلاث، والرسالةُ تحملُ {link}", () => {
    for (const language of MINIAPP_LANGUAGES) {
      const dict = miniAppDictionary(language);
      for (const step of earnTourSteps((k) => k)) expect(dict[step.text]?.trim()).toBeTruthy();
      expect(dict["driver.referrals.share.driver.text"]).toContain("{link}");
      expect(dict["driver.referrals.share.customer.text"]).toContain("{link}");
    }
  });
});

describe("WR-46 — أسهمُ التسجيل: تدلُّ على الإلزاميِّ التالي ولا تُغيّرُ شروطَه", () => {
  const cities = [{ id: "c1" }, { id: "c2" }];
  const empty = {
    fullName: "",
    cityId: null,
    service: null,
    vehicleType: null,
    plateNumber: "",
    nationalId: "",
  };

  it("بترتيبِ النموذج", () => {
    expect(driverOnboardingNextStep(empty, cities, false)).toBe("name");
    const named = { ...empty, fullName: "سائق" };
    expect(driverOnboardingNextStep(named, cities, false)).toBe("phone");
    expect(driverOnboardingNextStep(named, cities, true)).toBe("city");
    const city = { ...named, cityId: "c1" };
    expect(driverOnboardingNextStep(city, cities, true)).toBe("service");
    const svc = { ...city, service: "transport" as const };
    expect(driverOnboardingNextStep(svc, cities, true)).toBe("vehicle");
    const veh = { ...svc, vehicleType: "sedan" };
    expect(driverOnboardingNextStep(veh, cities, true)).toBe("plate");
    const plate = { ...veh, plateNumber: "ABC 123" };
    expect(driverOnboardingNextStep(plate, cities, true)).toBe("nationalId");
    expect(driverOnboardingNextStep({ ...plate, nationalId: "1234567890" }, cities, true)).toBe(
      "submit",
    );
  });

  it("الأسهمُ اختياريّة (زرُّ إخفاء) والشرطُ الإلزاميُّ باقٍ في `canSubmitDriverOnboarding`", () => {
    const src = read("../../onboarding/OnboardingRoot.tsx");
    expect(src).toContain('t("onboarding.guide.hide")');
    expect(src).toContain("canSubmitDriverOnboarding(draft, cities, phoneVerified)");
    for (const step of [
      "name",
      "phone",
      "city",
      "service",
      "vehicle",
      "plate",
      "nationalId",
      "submit",
    ]) {
      expect(src).toContain(`arrow("${step}")`);
      for (const language of MINIAPP_LANGUAGES) {
        expect(miniAppDictionary(language)[`onboarding.guide.${step}`]?.trim()).toBeTruthy();
      }
    }
    expect(src).toContain("scrollOnShow: false");
  });
});
