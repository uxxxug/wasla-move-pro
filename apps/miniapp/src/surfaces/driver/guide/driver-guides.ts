/**
 * الغرض: قواعدُ إرشادِ السائقِ ونصوصُ جولاتِه — البند `WR-46`. دوالُّ نقيّةٌ تُختبَرُ بلا متصفّح؛
 *   والشاشاتُ ترسمُ `GuideTour`/`GuideArrow` بما تُرجِعُه.
 * الحالة: منفّذ فعلياً — البند `WR-46`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/guide
 * يُستخدم من: `OffersScreen` (تذكيرُ «متوفر») و`OfferDetailScreen` (أوّلُ عرض) و`ReferralsScreen`
 *   («اربح معنا»).
 *
 * قراراتٌ:
 *   ١) تذكيرُ «متوفر» يظهرُ **ثلاثَ مرّاتٍ على الأكثر**، في جلساتٍ جديدةٍ حقيقيّةٍ وحدَها، ولا يظهرُ
 *      لسائقٍ متوفّرٍ أصلاً، ويُغلَقُ حينَ يُفعِّلُ. والسهمُ لا يُغيِّرُ الحالَ بنفسِه أبداً.
 *   ٢) إرشادُ أوّلِ عرضٍ مرّةً لكلِّ نوعٍ (مشوارٌ · توصيل)، ويبقى زرُّ الشرحِ اليدويِّ.
 *   ٣) جولةُ «اربح معنا» مرّةً واحدةً تلقائيّاً، وتُعادُ من زرِّ «كيف أسوّق؟».
 */

import type { GuideTourLabels, GuideTourStep } from "../../../system/ui/GuideTour.tsx";
import { type GuideProgress, guideCount, hasSeenGuide } from "../../../system/ui/guide-progress.ts";

export const DRIVER_GUIDE = {
  registration: "tour-driver-registration",
  availability: "tour-driver-availability",
  earn: "tour-driver-earn",
  offerTransport: "tour-driver-offer-transport",
  offerDelivery: "tour-driver-offer-delivery",
} as const;

/** أقصى مرّاتِ ظهورِ تذكيرِ «متوفر» التلقائيّ. */
export const AVAILABILITY_REMINDER_LIMIT = 3;

type Translate = (key: string) => string;

export function tourLabels(t: Translate): GuideTourLabels {
  return {
    next: t("guide.next"),
    done: t("guide.done"),
    skip: t("guide.skip"),
    progress: t("guide.progress"),
  };
}

/**
 * هل يظهرُ التذكيرُ في هذه الجلسة؟ `newSession` هي مطالبةُ الجلسةِ (`claimGuideSession`) —
 * تُطالَبُ مرّةً لكلِّ تحميلٍ عندَ أوّلِ لوحٍ مقروءٍ، أظهرَ التذكيرُ أم لا.
 */
export function availabilityReminderDue(input: {
  readonly progress: GuideProgress;
  readonly isAvailable: boolean;
  readonly newSession: boolean;
}): boolean {
  return (
    input.newSession &&
    !input.isAvailable &&
    guideCount(input.progress, DRIVER_GUIDE.availability) < AVAILABILITY_REMINDER_LIMIT
  );
}

export const AVAILABILITY_STEPS = (t: Translate): readonly GuideTourStep[] => [
  { target: "availability", text: t("driver.guide.availability.text") },
];

export type DriverOfferService = "transport" | "delivery";

export function offerGuideId(service: DriverOfferService): string {
  return service === "delivery" ? DRIVER_GUIDE.offerDelivery : DRIVER_GUIDE.offerTransport;
}

/** أوّلُ عرضٍ من هذا النوعِ لم يُشرَح بعد ⇒ تُفتَحُ الجولةُ تلقائيّاً. */
export function offerGuideDue(progress: GuideProgress, service: DriverOfferService): boolean {
  return !hasSeenGuide(progress, offerGuideId(service));
}

export function offerTourSteps(
  t: Translate,
  service: DriverOfferService,
  options: { readonly canAccept: boolean },
): readonly GuideTourStep[] {
  const steps: GuideTourStep[] = [
    { target: "offer-request", text: t(`driver.guide.offer.${service}.request`) },
    { target: "offer-places", text: t(`driver.guide.offer.${service}.places`) },
    { target: "offer-distance", text: t("driver.guide.offer.distance") },
  ];
  if (options.canAccept)
    steps.push({ target: "offer-accept", text: t("driver.guide.offer.accept") });
  steps.push({ target: "offer-reject", text: t("driver.guide.offer.reject") });
  steps.push({ target: "offer-actions", text: t(`driver.guide.offer.${service}.after`) });
  return steps;
}

export function earnGuideDue(progress: GuideProgress): boolean {
  return !hasSeenGuide(progress, DRIVER_GUIDE.earn);
}

/** جولةُ «اربح معنا»: أيُّ رابطٍ لمن، والرسائلُ الجاهزة، ثمّ الأرقامُ والمكافآت. */
export function earnTourSteps(t: Translate): readonly GuideTourStep[] {
  return [
    { target: "earn-code", text: t("driver.guide.earn.code") },
    { target: "earn-link-driverDirect", text: t("driver.guide.earn.driverLink") },
    { target: "earn-link-customerDirect", text: t("driver.guide.earn.customerLink") },
    { target: "earn-link-unified", text: t("driver.guide.earn.unifiedLink") },
    { target: "earn-share", text: t("driver.guide.earn.share") },
    { target: "earn-stats", text: t("driver.guide.earn.stats") },
    { target: "earn-ledger", text: t("driver.guide.earn.ledger") },
  ];
}

/** رسالةٌ جاهزةٌ لجمهورٍ بعينِه — برابطِه الصحيحِ لا غيرِه. */
export interface ShareMessage {
  readonly audience: "driver" | "customer";
  readonly link: string;
  /** النصُّ كاملاً بالرابط (للنسخ). */
  readonly text: string;
  /**
   * رابطُ مشاركةِ تيليجرام (`/share/url`) على أصلِ رابطِ الإحالةِ نفسِه — والرابطُ من الخادمِ
   * (بوتُ السائقين/العملاء)، فلا يُكتَبُ أصلٌ خارجيٌّ في الواجهة (F1-10). و`null` إن لم يكن رابطًا
   * صالحًا، فيبقى النسخُ وحدَه.
   */
  readonly shareUrl: string | null;
}

function shareUrlFor(link: string, body: string): string | null {
  let origin: string;
  try {
    origin = new URL(link).origin;
  } catch {
    return null;
  }
  if (!origin.startsWith("https:")) return null;
  return `${origin}/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(body)}`;
}

export function shareMessages(
  t: Translate,
  links: { readonly driverDirect: string; readonly customerDirect: string },
): readonly ShareMessage[] {
  const make = (audience: "driver" | "customer", link: string): ShareMessage => {
    const template = t(`driver.referrals.share.${audience}.text`);
    const text = template.replace("{link}", link);
    const body = template.replace("{link}", "").trim();
    return { audience, link, text, shareUrl: shareUrlFor(link, body) };
  };
  return [make("driver", links.driverDirect), make("customer", links.customerDirect)];
}
