/**
 * الغرض: شاشةُ الاقتباسِ `SR-04` — تقرأُ موقعَ الراكبِ، ثمَّ تسألُ الخادمَ حكماً
 *   واحداً، فتعرضُ مسافةً **موسومةً** ومدّةً صادقةً وبطاقاتَ الخدماتِ المخدومةِ
 *   في مدينتِه، **بلا سعرٍ ولا وسيلةِ دفعٍ** (البند `F2-04` · القسم 9.11).
 * الحالة: منفَّذٌ فعليّاً — البند `F2-04` (نصفُه المشروعُ).
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/quote
 * يُستخدم من: `apps/miniapp/src/surfaces/rider/RiderRoot.tsx` بعدَ تأكيدِ الوجهةِ
 *   في `SR-03`.
 * يُتوقع أن يستخدمه لاحقاً: `F2-05` يُضيفُ فعلَ «اطلُبْ» إلى بطاقةٍ متاحةٍ؛
 *   وحتّى يُبنى **لا زرَّ** ههنا، بل سطرٌ يقولُ إنَّ الطلبَ لم يُبنَ بعدُ.
 * ملاحظات مستقبلية: لا حقلَ سعرٍ ولا وسيلةَ دفعٍ في هذه الشاشةِ قبلَ إغلاقِ
 *   `DEC-11` بسندٍ نظاميٍّ مكتوبٍ (`ADR 0039` §٦ · `م13-7`).
 *
 * ## إضافةُ البند `F2-05` (2026-09-13)
 *
 * صارَ للبطاقةِ المتاحةِ **فعلُ طلبٍ**، ومعَه حقلُ ملاحظةٍ للسائقِ (`SR-04` في
 * الخارطةِ). والسطرُ الذي كانَ يقولُ «طلبُ الرحلةِ لم يُبنَ بعدُ» **باقٍ مفتاحاً
 * ونصّاً في القواميسِ** (القاعدة ح-1) ولم يُحذَف من أحدِها؛ وإنّما لم يُعَد
 * يُرسَمُ، لأنَّه صارَ **خبراً كاذباً** بعدَ أن بُني الطلبُ — وحفظُ النصِّ في
 * القاموسِ أمانةٌ، وعرضُه بعدَ نقضِه كذبٌ.
 *
 * ولماذا لا يُنشئُ الطلبَ ههنا: الإنشاءُ له عمرٌ يعيشُ دقائقَ وحالةٌ قد تُلغى،
 * وهذه الشاشةُ تجمعُ النيّةَ (خدمةٌ وملاحظةٌ ومفتاحُ تكرارٍ) وتُسلِّمُها إلى
 * `SR-05`. ولو أُنشئَ ههنا لَوجبَ نقلُ الحالةِ بينَ شاشتَينِ، ونقلُ الحالةِ بابُ
 * رحلةٍ تُنشَأُ مرّتَينِ.
 *
 * ومفتاحُ التكرارِ يُولَّدُ **عندَ الضغطِ** لا عندَ التركيبِ: مفتاحٌ يُولَّدُ مع
 * الشاشةِ يُعيدُ رحلةً قديمةً لو ضغطَ الراكبُ بعدَ إلغاءٍ، ومفتاحٌ لكلِّ ضغطةٍ
 * يُبطِلُ `ARCH-006`. فواحدٌ لكلِّ **نيّةٍ**: يُولَّدُ عندَ الضغطةِ ويُعادُ في كلِّ
 * محاولةٍ لتلكَ النيّةِ داخلَ `SR-05`.
 *
 * ## لماذا يُقرأُ موقعُ الراكبِ ههنا ولا يُورَّثُ من الشاشةِ السابقةِ
 *
 * `SR-03` تقرأُ الموقعَ **اختياراً** («موقعي» بدلاً من البحثِ)، فقد يُصادِقُ راكبٌ
 * وجهتَه بالكتابةِ ولا يُقرأُ له موقعٌ قطُّ. ولو ورَّثناهُ لَكانَ الانطلاقُ
 * أحياناً غائباً وأحياناً قديماً بدقائقَ، والمسافةُ حينَها **تُقاسُ عن موضعٍ
 * غادرَه صاحبُه**. فالقراءةُ ههنا في لحظةِ السؤالِ.
 *
 * ## ولماذا لا يُستعاضُ عن الموقعِ المرفوضِ بمركزِ المدينةِ
 *
 * مركزُ المدينةِ يُنتِجُ مسافةً **تبدو صحيحةً** وليسَت عن أحدٍ. ورفضُ الإذنِ
 * يُعرَضُ سبباً بمفتاحِه ومعَه فعلٌ إن كانَ له فعلٌ — وهذا عينُ ما قرَّرَته
 * `SR-03` في `locationRefusalKey`، ويُعادُ استعمالُه ولا يُكتَبُ ثانياً.
 *
 * ## وما لا تفعلُه هذه الشاشةُ عن قصدٍ
 *
 *   ــ **لا تعرضُ سعراً ولا وسيلةَ دفعٍ ولا موضعاً محفوظاً لهما**: آليّةُ الأجرةِ
 *      محجوبةٌ على قرارٍ نظاميٍّ خارجِ المشروعِ (`ADR 0039` §٤)، والإيرادُ اليومَ
 *      اشتراكُ السائقِ وحدَه (`ADR 0027`) — فالراكبُ لا يدفعُ للمنصّةِ شيئاً.
 *   ــ **لا تُظهِرُ زرَّ طلبٍ لا يفعلُ شيئاً**: زرٌّ صامتٌ يُقرأُ عطباً. (وبعدَ
 *      `F2-05` صارَ الزرُّ يفعلُ، ولا يُعرَضُ إلّا على بطاقةٍ **متاحةٍ**.)
 *   ــ **لا تخترعُ مدّةً**: تعرضُ امتناعَ `packages/domain/eta` بسببِه.
 *   ــ **لا تُخفي خدمةً غيرَ متاحةٍ**: تعرضُها معطَّلةً بسببِها.
 *   ــ **لا تحفظُ الاقتباسَ محلّيّاً**: يُعادُ سؤالُه في كلِّ تركيبٍ.
 */

import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-destination.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-quote.ts";
import { RIDE_NOTES_MAX_LENGTH } from "../../../../../../packages/domain/transport/ride-request.ts";
import {
  directionFor,
  MINIAPP_DEFAULT_LANGUAGE,
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import { PREPAY_WARNING_ACK_VERSION } from "../../../../../../packages/shared/prepay-warning/index.ts";
import {
  classifyFailure,
  failureFromThrown,
  shouldProbeReachability,
} from "../../../system/failure.ts";
import { deviceOnline, probeReachability } from "../../../system/health.ts";
import { Skeleton } from "../../../system/Skeleton.tsx";
import { SystemScreen } from "../../../system/SystemScreen.tsx";
import type { ScreenState } from "../../../system/state-text.ts";
import { GuideArrow } from "../../../system/ui/GuideArrow.tsx";
import { Glyph } from "../../../system/ui/icons.tsx";
import { openLocationSettings } from "../../../tg/index.ts";
import { type ConfirmedDestination, DestinationScreen } from "../destination/DestinationScreen.tsx";
import {
  type ConfirmedPlace,
  locationRefusalKey,
  offersLocationSettings,
  type PlaceWire,
  placeWire,
} from "../destination/destination-view.ts";
import { type DeviceFixResult, readFreshDeviceFix } from "../destination/device-fix.ts";
import { quoteGuideStep } from "../guide-steps.ts";
import { newIdempotencyKey, scheduledMomentText } from "../search/search-view.ts";
import { SosEntry } from "../sos/SosEntry.tsx";
import { CircleFirstOption } from "./CircleFirstOption.tsx";
import { type CircleFirstReader, readCircleFirstViaApi } from "./circle-first-api.ts";
import { PrepayWarningNotice } from "./PrepayWarningGate.tsx";
import { type QuoteRideResponse, quoteRide as quoteViaApi } from "./quote-api.ts";
import {
  destinationIsPickup,
  distanceLine,
  durationLine,
  isRetryableQuoteError,
  lastScheduleDateValue,
  localDateValue,
  pickupAtFrom,
  pickupAtOn,
  type QuoteOfferMode,
  quoteErrorKey,
  quoteRefusalKey,
  refusalRemedy,
  serviceCards,
} from "./quote-view.ts";
import { judgeRequestForm, notesFieldFor, requestSummaryLines } from "./request-form.ts";

export interface QuoteScreenProps {
  /** الوجهةُ كما صادَقَتْها `SR-03` — تُمرَّرُ ولا يُعادُ البحثُ عنها. */
  readonly destination: {
    readonly label: string;
    readonly lat: number;
    readonly lng: number;
    /** `LOC-TRUST-01` — ما أدخلَه الراكبُ عن الوجهة (اسمُه وملاحظاتُه ورابطُه ومصدرُ النقطة). */
    readonly place?: ConfirmedPlace;
  };
  /** يُحقَنُ كي تُختبَرَ الشاشةُ بلا شبكةٍ. */
  readonly quote?: (input: {
    readonly originLat: number;
    readonly originLng: number;
    readonly destinationLat: number;
    readonly destinationLng: number;
  }) => Promise<QuoteRideResponse>;
  /** ويُحقَنُ جسرُ الموقعِ كي لا يُحتاجَ مُضيفُ تيليجرام في اختبارٍ. */
  readonly readDeviceLocation?: () => Promise<DeviceFixResult>;
  readonly openSettings?: () => void;
  readonly onBack?: () => void;
  readonly showTitle?: boolean;
  /** مدخلُ الاستغاثةِ (`PD-020` · `ADR 0159`) — اختياريٌّ: يُرسَمُ إذا مُرِّرَ. */
  readonly onOpenSos?: () => void;
  /**
   * `WR-16C` — الخدمةُ التي اختارَها الراكبُ في الرئيسية: تُعرَضُ بطاقتُها وحدَها، ونصوصُ مكانِ
   * الالتقاطِ تتبعُها («الاستلام» للتوصيل). غائبةٌ ⇒ كلُّ البطاقاتِ كما كان.
   */
  readonly service?: "transport" | "delivery";
  /**
   * `WR-16C` — مكانُ الاستلامِ **مؤكَّدًا قبلَ الوجهة** (التوصيلُ يبدأُ بالاستلام): يُعتمَدُ
   * التقاطًا بلا سؤالٍ ثانٍ، ويبقى قابلًا للتغيير. غائبٌ ⇒ يُسأَلُ عن الالتقاطِ أوّلًا كما كان.
   */
  readonly initialPickup?: ConfirmedDestination;
  /**
   * `WR-51` — «تعديل الوجهة» من ملخّصِ ما قبلَ الإرسال: رجوعٌ إلى شاشةِ الوجهةِ نفسِها (لا إلى الرئيسيّة).
   * غائبٌ ⇒ لا رابطَ تعديل (زرٌّ بلا مسارٍ لا يُرسَم).
   */
  readonly onEditDestination?: () => void;
  /** `WR-51` — يُبلَّغُ المركِّبُ بكلِّ مكانِ انطلاقٍ مؤكَّد، فيبقى إن رجعَ الراكبُ ليعدِّلَ الوجهة. */
  readonly onPickupConfirmed?: (pickup: ConfirmedDestination) => void;
  /**
   * `F2-05`: تُسلَّمُ النيّةُ ولا تُنشَأُ الرحلةُ ههنا. و`null` في الملاحظةِ يعني
   * «لا ملاحظةَ» لا «ملاحظةٌ فارغةٌ»، والمفتاحُ مُولَّدٌ لتلكَ النيّةِ وحدَها.
   */
  readonly onRequest?: (intent: {
    readonly service: string;
    readonly originLat: number;
    readonly originLng: number;
    readonly destinationLat: number;
    readonly destinationLng: number;
    readonly destinationLabel: string;
    readonly pickupLabel: string | null;
    /** `LOC-TRUST-01` — الاسمُ المُرسَلُ للوجهة: اسمُ الراكبِ أو `null` (لا وصفُ العرض). */
    readonly destinationUserLabel?: string | null;
    readonly pickupPlace?: PlaceWire | null;
    readonly dropoffPlace?: PlaceWire | null;
    readonly notes: string | null;
    readonly idempotencyKey: string;
    /** `ORDER-TERMS-01` — وقتُ حضورِ السائقِ ISO؛ `null` ⇒ الآن. */
    readonly pickupAt?: string | null;
    /** `ORDER-OFFER-01` — ما يعرضُه الراكبُ بالريال؛ `null` ⇒ قابلٌ للتفاوض. */
    readonly offerSar?: number | null;
    /** `WR-05` — سياسةُ المبلغ. */
    readonly offerMode?: QuoteOfferMode;
    /**
     * `WR-33` — إقرارُ تنبيهِ التحويلاتِ المسبقة. **إلزاميٌّ** في هذا العقد: لا تخرجُ نيّةٌ من
     * الشاشةِ إلّا من زرِّ الإرسالِ الموسومِ «فهمت — أرسل الطلب» تحتَ `PrepayWarningNotice`.
     */
    readonly prepayWarningAck: string;
    /** `WR-65` — «اطلب من دائرتي أولًا»: يحضرُ `true` وحدَه، وغيابُه المسارُ العاديُّ حرفًا. */
    readonly circleFirst?: true;
  }) => void;
  /** `WR-65` — قارئُ العدِّ الحيِّ لسائقي الدائرة؛ يُحقَنُ في الاختبار. */
  readonly readCircleFirst?: CircleFirstReader;
  readonly initialLanguage?: MiniAppLanguage;
}

/** `WR-05` — مفاتيحُ صريحةٌ (لا قوالبَ) كي يراها حارسُ تغطيةِ المفاتيح. */
const OFFER_MODE_LABEL = {
  fixed: "rider.quote.offerMode.fixed",
  suggested: "rider.quote.offerMode.suggested",
  open: "rider.quote.offerMode.open",
} as const satisfies Record<QuoteOfferMode, string>;
const OFFER_MODE_HINT = {
  fixed: "rider.quote.offerMode.fixedHint",
  suggested: "rider.quote.offerMode.suggestedHint",
  open: "rider.quote.offerMode.openHint",
} as const satisfies Record<QuoteOfferMode, string>;

type QuoteState =
  /** `LOC-TRUST-01`: لا اقتباسَ ولا طلبَ قبلَ أن يُؤكِّدَ الراكبُ مكانَ الالتقاطِ صراحةً. */
  | { readonly kind: "pickup_required" }
  | { readonly kind: "locating" }
  | { readonly kind: "asking" }
  | { readonly kind: "location_refused"; readonly reason: string }
  | {
      readonly kind: "accepted";
      readonly response: Extract<QuoteRideResponse, { accepted: true }>;
      /**
       * الانطلاقُ **كما قِيسَ عليه هذا الاقتباسُ** — يُحفَظُ كي يُطلَبَ عن الموضعِ
       * الذي قِيسَت عنه المسافةُ، لا عن قراءةٍ ثانيةٍ قد تختلفُ بمئاتِ الأمتارِ.
       */
      readonly origin: { readonly lat: number; readonly lng: number };
    }
  | {
      readonly kind: "refused";
      readonly refusal: string;
      readonly cityName: { readonly ar: string; readonly en: string } | null;
    }
  | { readonly kind: "rejected"; readonly code: string };

type SystemState = { readonly screen: ScreenState } | null;

function codeOf(thrown: unknown): string | null {
  if (thrown !== null && typeof thrown === "object" && "code" in thrown) {
    const code = (thrown as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

async function screenFor(thrown: unknown): Promise<ScreenState | null> {
  const failure = failureFromThrown(thrown);
  if (failure === null) return null;
  const online = deviceOnline();
  const probe = shouldProbeReachability(failure, online) ? await probeReachability() : "not_probed";
  return classifyFailure(failure, probe, online);
}

/** `WR-16C` — نصّا مكانِ الالتقاطِ بحسبِ الخدمة: الراكبُ «يُلتقَط»، والطلبُ «يُستلَم». */
export function pickupTextFor(service: "transport" | "delivery" | undefined): {
  readonly named: string;
  readonly change: string;
} {
  return service === "delivery"
    ? { named: "rider.pickup.delivery.named", change: "rider.pickup.delivery.change" }
    : { named: "rider.pickup.named", change: "rider.pickup.change" };
}

export function QuoteScreen({
  destination,
  quote = quoteViaApi,
  readDeviceLocation = readFreshDeviceFix,
  openSettings = () => void openLocationSettings(),
  onBack,
  showTitle = true,
  onOpenSos,
  onRequest,
  service,
  initialPickup,
  onEditDestination,
  onPickupConfirmed,
  initialLanguage = MINIAPP_DEFAULT_LANGUAGE,
  readCircleFirst = readCircleFirstViaApi,
}: QuoteScreenProps) {
  const [language] = useState<MiniAppLanguage>(initialLanguage);
  const [state, setState] = useState<QuoteState>({ kind: "pickup_required" });
  const [system, setSystem] = useState<SystemState>(null);
  /** ملاحظةُ السائقِ — نصٌّ خامٌّ يُشذَّبُ عندَ التسليمِ لا عندَ كلِّ محرفٍ. */
  const [notes, setNotes] = useState("");
  /** `ORDER-TERMS-01` — «الآن» أو وقتٌ محدَّدٌ «HH:MM». */
  const [pickupMode, setPickupMode] = useState<"now" | "later">("now");
  const [pickupClock, setPickupClock] = useState("");
  /** `WR-51` — تاريخُ الموعدِ ظاهرٌ مع ساعتِه: لا يُقرأُ «غداً» من ساعةٍ وحدَها. */
  const [pickupDate, setPickupDate] = useState(() => localDateValue(new Date()));
  /**
   * `WR-51` — **مفتاحُ تكرارٍ واحدٌ لهذا النموذج**: يُولَّدُ عندَ أوّلِ إرسالٍ ناجحِ الحكمِ ويُعادُ في كلِّ
   * ضغطةٍ تاليةٍ، فلا تُنشئُ ضغطتانِ سريعتانِ طلبَين (`ARCH-006`).
   */
  const intentKey = useRef<string | null>(null);
  const sentRef = useRef(false);
  const [sending, setSending] = useState(false);
  /** `WR-06` — «في وقت محدّد» بلا وقتٍ يُقرأ لا يُرسَلُ «الآن» صامتًا. */
  const [pickupError, setPickupError] = useState(false);
  /** `ORDER-OFFER-01` — «المبلغ الذي تدفعه»: نصٌّ خامٌّ، وفارغُه «قابلٌ للتفاوض». */
  const [offerText, setOfferText] = useState("");
  const [offerError, setOfferError] = useState<"required" | "invalid" | null>(null);
  // `WR-05` — لا افتراضَ لمبلغٍ: البدءُ «بلا سعر» حتّى يختارَ الراكبُ غيرَه بنفسِه.
  const [offerMode, setOfferMode] = useState<QuoteOfferMode>("open");
  const [circleFirst, setCircleFirst] = useState(false);
  /** خطأُ تحقُّقِ وصفِ الطردِ — يُعرَضُ عندَ الضغطِ على «اطلُبْ» للتوصيلِ. */
  const [parcelError, setParcelError] = useState<string | null>(null);
  const [notesTooLong, setNotesTooLong] = useState(false);
  /** `WR-17` — مدخلٌ بلا خدمةٍ مختارةٍ يسألُ عنها داخلَ النموذج، لا ببطاقاتٍ بأزرارِ طلب. */
  const [pickedService, setPickedService] = useState<"transport" | "delivery" | null>(null);
  /**
   * `UI-PICKUP-01` · `LOC-TRUST-01`: مكانُ الالتقاطِ **كما أكّدَه الراكبُ** — بموقعِ جهازِه
   * أو اقتراحٍ أو رابطٍ أو إحداثيّات. وكانَ `null` يعني «موقعَ الجهازِ» يُقرأُ بصمتٍ ويُعتمَدُ
   * بلا عرضٍ ولا تأكيد (PRD-008: نقطةٌ راكدةٌ قربَ معلَمٍ بعيد). الآنَ لا يُعتمَدُ مكانٌ بصمت:
   * الشاشةُ تبدأُ باختيارِه، ولا اقتباسَ قبلَه.
   */
  const [manualPickup, setManualPickup] = useState<ConfirmedDestination | null>(
    initialPickup ?? null,
  );
  const [pickingPickup, setPickingPickup] = useState(initialPickup === undefined);
  const mounted = useRef(true);
  /** ردٌّ متأخِّرٌ لسؤالٍ قديمٍ **يُطرَحُ** ولا يُعرَضُ (عينُ حكمِ `SR-03`). */
  const issued = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const t = miniAppTranslator(language);

  const ask = useCallback(async () => {
    const ticket = ++issued.current;
    setSystem(null);
    if (manualPickup === null) {
      setState({ kind: "pickup_required" });
      return;
    }
    const here = { lat: manualPickup.lat, lng: manualPickup.lng };
    // `RIDE-SAMESPOT-01`: وجهةٌ هيَ موضعُ الالتقاطِ نفسُه لا تُسأَلُ ولا تُطلَبُ.
    if (destinationIsPickup(here, { lat: destination.lat, lng: destination.lng })) {
      setState({ kind: "refused", refusal: "DESTINATION_IS_PICKUP", cityName: null });
      return;
    }
    setState({ kind: "asking" });
    try {
      const response = await quote({
        originLat: here.lat,
        originLng: here.lng,
        destinationLat: destination.lat,
        destinationLng: destination.lng,
      });
      if (!mounted.current || ticket !== issued.current) return;
      if (response.accepted) {
        setState({ kind: "accepted", response, origin: { lat: here.lat, lng: here.lng } });
        return;
      }
      setState({
        kind: "refused",
        refusal: response.refusal,
        cityName:
          response.city === null ? null : { ar: response.city.nameAr, en: response.city.nameEn },
      });
    } catch (thrown) {
      const screen = await screenFor(thrown);
      if (!mounted.current || ticket !== issued.current) return;
      if (screen !== null) {
        setSystem({ screen });
        return;
      }
      setState({ kind: "rejected", code: codeOf(thrown) ?? "UNKNOWN" });
    }
  }, [quote, destination.lat, destination.lng, manualPickup]);

  useEffect(() => {
    void ask();
  }, [ask]);

  if (pickingPickup) {
    return (
      <DestinationScreen
        purpose={service === "delivery" ? "deliveryPickup" : "pickup"}
        initialLanguage={language}
        readDeviceLocation={readDeviceLocation}
        openSettings={openSettings}
        {...(manualPickup === null ? {} : { onBack: () => setPickingPickup(false) })}
        // `WR-51` (ADR 0313) — لا قراءةَ للموقعِ عندَ الفتح: «استخدم موقعي الحالي» زرٌّ أعلى الخيارات.
        // ورجوعٌ داخليٌّ لمن يُعدِّلُ مكاناً مؤكَّداً فقط؛ وإلّا فرجوعُ الإطارِ يعودُ إلى الوجهة.
        {...(onOpenSos === undefined ? {} : { onOpenSos })}
        onConfirmed={(point) => {
          setManualPickup(point);
          setPickingPickup(false);
          onPickupConfirmed?.(point);
        }}
      />
    );
  }

  if (system !== null) {
    return <SystemScreen language={language} state={system.screen} onAction={() => void ask()} />;
  }

  const pickByName = (
    <button type="button" className="sys__action" onClick={() => setPickingPickup(true)}>
      {t("rider.pickup.byName")}
    </button>
  );

  const cityLine = (name: { readonly ar: string; readonly en: string } | null) =>
    name === null ? null : (
      <p className="qt__city">
        {t("rider.quote.city").replace("{city}", language === "ar" ? name.ar : name.en)}
      </p>
    );

  const body = () => {
    if (state.kind === "pickup_required") {
      return (
        <div className="sys" role="status">
          <p className="sys__body">{t("rider.pickup.required")}</p>
          <button type="button" className="sys__action" onClick={() => setPickingPickup(true)}>
            {t("rider.pickup.choose")}
          </button>
        </div>
      );
    }

    if (state.kind === "locating" || state.kind === "asking") {
      return (
        <div className="qt__pending" aria-busy="true">
          <p className="sys__hint">
            {t(state.kind === "locating" ? "rider.quote.locating" : "rider.quote.asking")}
          </p>
          <Skeleton />
        </div>
      );
    }

    if (state.kind === "location_refused") {
      return (
        <div className="sys" role="alert">
          <p className="sys__body">{t(locationRefusalKey(state.reason))}</p>
          {pickByName}
          <button type="button" className="qt__retry" onClick={() => void ask()}>
            {t("rider.quote.retry")}
          </button>
          {offersLocationSettings(state.reason) && (
            <button type="button" className="sys__action" onClick={() => openSettings()}>
              {t("rider.destination.location.settings")}
            </button>
          )}
        </div>
      );
    }

    if (state.kind === "rejected") {
      return (
        <div className="sys" role="alert">
          <p className="sys__body">{t(quoteErrorKey(state.code))}</p>
          {isRetryableQuoteError(state.code) && (
            <button type="button" className="sys__action" onClick={() => void ask()}>
              {t("rider.quote.retry")}
            </button>
          )}
        </div>
      );
    }

    if (state.kind === "refused") {
      const remedy = refusalRemedy(state.refusal);
      return (
        <div className="sys" role="alert">
          <p className="sys__body">{t(quoteRefusalKey(state.refusal))}</p>
          {cityLine(state.cityName)}
          {remedy === "RELOCATE" && (
            <button type="button" className="sys__action" onClick={() => setPickingPickup(true)}>
              {t("rider.quote.remedy.relocate")}
            </button>
          )}
          {remedy === "PICK_ANOTHER_DESTINATION" && onBack !== undefined && (
            <button type="button" className="sys__action" onClick={() => onBack?.()}>
              {t("rider.quote.remedy.pickAnother")}
            </button>
          )}
          {state.refusal === "DESTINATION_IS_PICKUP" && pickByName}
          {/* `NONE`: لا زرَّ — «مدينتُك بلا حدٍّ مرسومٍ» لا يُصلِحُه الراكبُ. */}
        </div>
      );
    }

    return (
      <RequestForm
        language={language}
        response={state.response}
        origin={state.origin}
        destination={destination}
        service={service}
        pickup={manualPickup}
        onChangePickup={() => setPickingPickup(true)}
        onBack={onBack}
        onEditDestination={onEditDestination}
        onRequest={onRequest}
        circleFirst={{ checked: circleFirst, set: setCircleFirst, read: readCircleFirst }}
        form={{
          sentRef,
          sending,
          setSending,
          pickupDate,
          setPickupDate,
          idempotencyKey: () => {
            intentKey.current ??= newIdempotencyKey();
            return intentKey.current;
          },
          notes,
          setNotes,
          pickupMode,
          setPickupMode,
          pickupClock,
          setPickupClock,
          pickupError,
          setPickupError,
          offerText,
          setOfferText,
          offerError,
          setOfferError,
          offerMode,
          setOfferMode,
          parcelError,
          setParcelError,
          notesTooLong,
          setNotesTooLong,
          pickedService,
          setPickedService,
        }}
      />
    );
  };

  const sectionName = showTitle ? { "aria-labelledby": "qt-title" as const } : {};
  return (
    <section className="qt" dir={directionFor(language)} {...sectionName}>
      {showTitle ? (
        <h1 className="qt__title" id="qt-title">
          {t("rider.quote.title")}
        </h1>
      ) : null}
      <p className="qt__destination">
        {/* WR-51 (E2E) — في التوصيلِ «التسليم» لا «الوجهة»: المصطلحُ نفسُه في كلِّ شاشات التوصيل. */}
        {t(
          service === "delivery" ? "rider.quote.dropoff.delivery" : "rider.quote.destination",
        ).replace("{label}", destination.label)}
      </p>
      {body()}
      {onBack === undefined ? null : (
        <button type="button" className="qt__back" onClick={() => onBack()}>
          {t("rider.quote.back")}
        </button>
      )}

      {/* مدخلُ الاستغاثةِ (`PD-020`) — يُرسَمُ إذا مُرِّرَ، فيبقى البابُ في كلِّ سطحٍ. */}
      {onOpenSos === undefined ? null : <SosEntry onOpen={onOpenSos} language={language} />}
    </section>
  );
}

/** `WR-17` — قيمُ النموذجِ وأفعالُه: تُحفَظُ في `QuoteScreen` فلا تضيعُ حينَ يُغيَّرُ مكانُ الالتقاط. */
export interface RequestFormModel {
  /** `WR-51` — تاريخُ الموعدِ «YYYY-MM-DD». اختياريٌّ لاختباراتٍ أقدم (يبقى السلوكُ القديم). */
  readonly pickupDate?: string;
  readonly setPickupDate?: (value: string) => void;
  /** `WR-51` — مفتاحُ النيّةِ الثابت؛ غائبٌ ⇒ مفتاحٌ جديدٌ لكلِّ حكمٍ ناجح (السلوكُ القديم). */
  readonly idempotencyKey?: () => string;
  /**
   * `WR-51` — حارسُ الضغطةِ المزدوجة: مرجعٌ يُقرأُ متزامناً (الحالةُ لا تتغيّرُ قبلَ الرسمِ التالي)،
   * وحالةٌ تُعطِّلُ الزرَّ وتقولُ «جارٍ الإرسال». يملكُهما المركِّبُ كي يبقى النموذجُ دالّةً تُرسَمُ بلا DOM.
   */
  readonly sentRef?: { current: boolean };
  readonly sending?: boolean;
  readonly setSending?: (value: boolean) => void;
  readonly notes: string;
  readonly setNotes: (value: string) => void;
  readonly pickupMode: "now" | "later";
  readonly setPickupMode: (value: "now" | "later") => void;
  readonly pickupClock: string;
  readonly setPickupClock: (value: string) => void;
  readonly pickupError: boolean;
  readonly setPickupError: (value: boolean) => void;
  readonly offerText: string;
  readonly setOfferText: (value: string) => void;
  readonly offerError: "required" | "invalid" | null;
  readonly setOfferError: (value: "required" | "invalid" | null) => void;
  readonly offerMode: QuoteOfferMode;
  readonly setOfferMode: (value: QuoteOfferMode) => void;
  readonly parcelError: string | null;
  readonly setParcelError: (value: string | null) => void;
  readonly notesTooLong: boolean;
  readonly setNotesTooLong: (value: boolean) => void;
  readonly pickedService: "transport" | "delivery" | null;
  readonly setPickedService: (value: "transport" | "delivery") => void;
}

export interface RequestFormProps {
  readonly language: MiniAppLanguage;
  readonly response: Extract<QuoteRideResponse, { accepted: true }>;
  readonly origin: { readonly lat: number; readonly lng: number };
  readonly destination: QuoteScreenProps["destination"];
  readonly service: "transport" | "delivery" | undefined;
  readonly pickup: ConfirmedDestination | null;
  readonly onChangePickup: () => void;
  readonly onBack?: (() => void) | undefined;
  readonly onEditDestination?: (() => void) | undefined;
  readonly onRequest?: QuoteScreenProps["onRequest"];
  readonly form: RequestFormModel;
  /** `WR-65` — غيابُه (الاختباراتُ القديمة) لا يرسمُ الخيارَ ولا يغيّرُ النيّة. */
  readonly circleFirst?: {
    readonly checked: boolean;
    readonly set: (value: boolean) => void;
    readonly read: CircleFirstReader;
  };
}

/**
 * `WR-17` — **نموذجُ الطلبِ الواحد** بعدَ تأكيدِ المكانَين: مراجعةٌ مختصرة، ثمَّ السعرُ بحالاتِه الثلاث،
 * ثمَّ الملاحظةُ أو وصفُ الطرد، ثمَّ وقتُ الحضور، ثمَّ بيانُ الدفع، ثمَّ زرُّ إرسالٍ واحد. لا «رحلة
 * مقترحة» ولا قائمةَ «الخدماتِ في مدينتك» ولا زرَّ «اطلب هذه الخدمة» لكلِّ بطاقة. ومُصدَّرٌ كي يُرسَمَ
 * في الاختبارِ بلا شبكة (المستودعُ بلا DOM).
 */
export function RequestForm({
  language,
  response,
  origin,
  destination,
  service,
  pickup: manualPickup,
  onChangePickup,
  onBack,
  onEditDestination,
  onRequest,
  form,
  circleFirst,
}: RequestFormProps) {
  const t = miniAppTranslator(language);
  /**
   * `WR-51` — ضغطةٌ ثانيةٌ قبلَ أن تنتقلَ الشاشةُ لا تُرسِلُ نيّةً ثانية: المرجعُ يُقرأُ متزامناً (الحالةُ
   * لا تتغيّرُ قبلَ الرسمِ التالي)، والحالةُ تُعطِّلُ الزرَّ وتقولُ «جارٍ الإرسال».
   */
  const sent = form.sentRef ?? { current: false };
  const sending = form.sending ?? false;
  const setSending = form.setSending ?? (() => {});
  const pickupText = pickupTextFor(service);
  const {
    notes,
    setNotes,
    pickupMode,
    setPickupMode,
    pickupClock,
    setPickupClock,
    pickupError,
    setPickupError,
    offerText,
    setOfferText,
    offerError,
    setOfferError,
    offerMode,
    setOfferMode,
    parcelError,
    setParcelError,
    notesTooLong,
    setNotesTooLong,
    pickedService,
    setPickedService,
  } = form;
  const setPickingPickup = (_: true) => onChangePickup();
  const cityLine = (name: { readonly ar: string; readonly en: string }) => (
    <p className="qt__city">
      {t("rider.quote.city").replace("{city}", language === "ar" ? name.ar : name.en)}
    </p>
  );
  const distance = distanceLine(response.distance);
  const duration = durationLine(response.eta);
  // `WR-17`: لا قائمةَ «الخدماتِ في مدينتك» ولا زرَّ طلبٍ لكلِّ بطاقة. الخدمةُ اختيرَت في الرئيسية
  // (`WR-16C`)، فيُحكَمُ على إتاحتِها وحدَها؛ وغيابُها (مدخلٌ قديم) يُسألُ عنه **داخلَ النموذج**.
  const cards = serviceCards(response.services);
  const chosen = service ?? pickedService;
  const chosenCard =
    chosen === null ? null : (cards.find((card) => card.service === chosen) ?? null);
  const choosable = cards.filter((card) => card.available);
  const notesField = notesFieldFor(chosen ?? "transport");
  const submit = () => {
    if (sent.current) return;
    if (chosen === null || chosenCard === null || !chosenCard.available) return;
    if (onRequest === undefined || manualPickup === null) return;
    const judged = judgeRequestForm({
      service: chosen,
      origin,
      destination: {
        lat: destination.lat,
        lng: destination.lng,
        label: destination.label,
        // الاسمُ المُرسَلُ هوَ ما كتبَه الراكبُ أو اختارَه — لا وصفُ «نقطة بلا اسم».
        userLabel: destination.place === undefined ? destination.label : destination.place.label,
        place: destination.place === undefined ? null : placeWire(destination.place),
      },
      pickup: {
        label: manualPickup.place === undefined ? manualPickup.label : manualPickup.place.label,
        place: manualPickup.place === undefined ? null : placeWire(manualPickup.place),
      },
      notes,
      offerMode,
      offerText,
      pickupMode,
      pickupClock,
      ...(form.pickupDate === undefined ? {} : { pickupDate: form.pickupDate }),
      // مفتاحٌ واحدٌ لهذه النيّةِ، ويُعادُ في كلِّ محاولةٍ (`ARCH-006`) — وفي كلِّ ضغطةٍ (`WR-51`).
      idempotencyKey: form.idempotencyKey ?? newIdempotencyKey,
    });
    // `WR-65` (ADR 0327) — «اطلب من دائرتي أولًا» للنقلِ وحدَه، و`true` حرفيًّا وحدَه يُضافُ للنيّة؛
    // وغيابُه يتركُ النيّةَ كما كانت حرفًا (المسارُ العاديُّ بلا حقلٍ زائد).
    const verdict =
      judged.ok && circleFirst?.checked === true && chosen === "transport"
        ? { ...judged, intent: { ...judged.intent, circleFirst: true as const } }
        : judged;
    setParcelError(verdict.ok || verdict.field !== "parcel" ? null : verdict.errorKey);
    setNotesTooLong(!verdict.ok && verdict.field === "notes");
    setOfferError(verdict.ok || verdict.field !== "offer" ? null : verdict.error);
    setPickupError(!verdict.ok && verdict.field === "pickupAt");
    // `WR-33` · `WR-17` (2026-11-14) — التنبيهُ معروضٌ فوقَ الزرِّ في كلِّ طلب، والزرُّ نفسُه إقرارُه
    // («فهمت — أرسل الطلب»): ضغطةٌ واحدةٌ تُقِرُّ وتُرسِل بدلَ «أرسل» ثمَّ «فهمت — أرسل» المكرَّرة.
    if (!verdict.ok || sent.current) return;
    sent.current = true;
    setSending(true);
    onRequest({ ...verdict.intent, prepayWarningAck: PREPAY_WARNING_ACK_VERSION });
  };
  // `WR-44` — سهمُ الخطوةِ التالية: نقطةُ الالتقاطِ ثمَّ المبلغُ (إن لزمَ) ثمَّ زرُّ الإرسال.
  const quoteStep = quoteGuideStep({
    serviceChosen: chosen !== null,
    pickupChosen: manualPickup !== null,
    offerRequired: offerMode !== "open",
    offerText,
    canRequest: onRequest !== undefined,
  });
  const nextLabel = t("rider.guide.next");
  const nowDate = new Date();
  const scheduledAt =
    pickupMode !== "later"
      ? null
      : form.pickupDate === undefined
        ? pickupAtFrom(pickupClock, nowDate)
        : pickupAtOn(form.pickupDate, pickupClock, nowDate);
  const scheduledText = scheduledMomentText(t, scheduledAt, nowDate.getTime());
  const summary = requestSummaryLines({
    t,
    pickupLabel: manualPickup?.label ?? null,
    destinationLabel: destination.label,
    serviceLabel: chosenCard === null ? null : t(chosenCard.labelKey),
    offerMode,
    offerText,
    notes,
    pickupMode,
    scheduledText,
  });
  return (
    <div className="qt__result">
      {/*
       * ## المراجعةُ المختصرة — لا شاشةَ تسعيرٍ ولا «رحلة مقترحة» (`WR-17`)
       *
       * الخدمةُ والمكانانِ والمسافةُ والمدّةُ في كتلةٍ واحدةٍ أعلى النموذج، والمسافةُ موسومةٌ دائمًا
       * (`ADR 0024`). وما سواها حقولُ الطلبِ نفسُها ثمَّ زرُّ إرسالٍ واحد.
       */}
      <section className="qt__review" aria-label={t("rider.quote.review")}>
        {chosenCard !== null && (
          <p className="qt__review-service">
            <span className="qt__card-icon">
              <Glyph name={chosenCard.service === "delivery" ? "parcel" : "car"} />
            </span>
            <span className="qt__card-label">{t(chosenCard.labelKey)}</span>
          </p>
        )}
        {cityLine({ ar: response.city.nameAr, en: response.city.nameEn })}
        <div className="qt__pickup">
          <p className="qt__pickup-line">
            {manualPickup === null
              ? t("rider.pickup.required")
              : t(pickupText.named).replace("{label}", manualPickup.label)}
          </p>
          <GuideArrow
            active={quoteStep === "pickup"}
            label={t("rider.quote.guide.pickup")}
            jumpLabel={nextLabel}
          >
            <button
              type="button"
              className="qt__pickup-change"
              onClick={() => setPickingPickup(true)}
            >
              {t(pickupText.change)}
            </button>
          </GuideArrow>
        </div>
        <section className="qt__measures" aria-label={t("rider.quote.measures")}>
          {distance === null ? (
            // وسمٌ مجهولٌ أو قيمةٌ لا تُقاسُ: يُقالُ ولا يُعرَضُ رقمٌ بلا وسمٍ.
            <span className="qt__measure qt__measure--off">
              {t("rider.quote.distance.unavailable")}
            </span>
          ) : (
            <span className="qt__measure">
              <span className="qt__value">
                {t(distance.key).replace("{value}", String(distance.value))}
              </span>
              {/* الوسمُ يُعرَضُ دائماً مُلاصِقاً للقيمةِ (`ADR 0024`). */}
              <span className="qt__tag">{t(distance.kindKey)}</span>
            </span>
          )}
          {duration.kind === "ROUTED" ? (
            <span className="qt__measure">
              <span className="qt__value">
                {t("rider.quote.durationMinutes").replace("{value}", String(duration.minutes))}
              </span>
            </span>
          ) : (
            <span className="qt__measure qt__measure--off">{t(duration.reasonKey)}</span>
          )}
        </section>
      </section>

      {chosenCard !== null && !chosenCard.available ? (
        // الخدمةُ المختارةُ غيرُ مخدومةٍ في المدينة: سببُها، ولا نموذجَ يُرفَضُ حتمًا.
        <div className="sys" role="alert">
          <p className="sys__body">
            {t(chosenCard.reasonKey ?? "rider.quote.service.unavailable")}
          </p>
          {onBack !== undefined && (
            <button type="button" className="sys__action" onClick={() => onBack?.()}>
              {t("rider.quote.remedy.pickAnother")}
            </button>
          )}
        </div>
      ) : choosable.length === 0 ? (
        <p className="sys__hint">{t("rider.quote.services.empty")}</p>
      ) : (
        <>
          <section className="qt__request" aria-label={t("rider.quote.request.section")}>
            {service === undefined && (
              // مدخلٌ بلا خدمةٍ مختارة: السؤالُ داخلَ النموذجِ، ولا يُفترَضُ عنه شيء.
              <fieldset className="qt__pickup">
                <legend className="qt__notes-label">{t("rider.home.service.legend")}</legend>
                {choosable.map((card) => (
                  <label key={card.service} className="qt__pickup-option">
                    <input
                      type="radio"
                      name="qt-service"
                      value={card.service}
                      checked={pickedService === card.service}
                      onChange={() => setPickedService(card.service)}
                    />
                    {t(card.labelKey)}
                  </label>
                ))}
              </fieldset>
            )}
            {/*
             * `WR-05` · `WR-17` — السعرُ داخلَ نموذجِ الطلبِ بثلاثِ حالاتٍ، لا شاشةً مستقلّة:
             * محدَّدٌ (غيرُ قابلٍ للتفاوض) · مقترَحٌ (قابلٌ للتفاوض) · بلا سعرٍ (اتفاقٌ في المحادثة).
             * والمنصّةُ لا تحسبُ ولا تقترحُ ولا تُحصّلُ (DEC-11 §١).
             */}
            <fieldset className="qt__pickup qt__offer-mode">
              <legend className="qt__notes-label">{t("rider.quote.offerMode.title")}</legend>
              {(["fixed", "suggested", "open"] as const).map((mode) => (
                <label key={mode} className="qt__pickup-option">
                  <input
                    type="radio"
                    name="qt-offer-mode"
                    value={mode}
                    checked={offerMode === mode}
                    onChange={() => {
                      setOfferMode(mode);
                      setOfferError(null);
                    }}
                  />
                  {t(OFFER_MODE_LABEL[mode])}
                </label>
              ))}
            </fieldset>
            {offerMode !== "open" && (
              <>
                <label className="qt__notes-label" htmlFor="qt-offer">
                  {t("rider.quote.offer.label")}
                </label>
                <GuideArrow
                  active={quoteStep === "offer"}
                  label={t("rider.quote.guide.offer")}
                  jumpLabel={nextLabel}
                >
                  <input
                    id="qt-offer"
                    className="qt__offer"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    aria-required="true"
                    aria-invalid={offerError !== null}
                    value={offerText}
                    placeholder={t("rider.quote.offer.placeholder")}
                    onChange={(event) => {
                      setOfferText(event.target.value);
                      if (offerError !== null) setOfferError(null);
                    }}
                  />
                </GuideArrow>
              </>
            )}
            {offerError !== null && (
              <p className="qt__notes-error" role="alert">
                {t(
                  offerError === "required"
                    ? "rider.quote.offerMode.required"
                    : "rider.quote.offer.error",
                )}
              </p>
            )}
            <p className="qt__notes-hint">{t(OFFER_MODE_HINT[offerMode])}</p>
            {circleFirst !== undefined && chosen === "transport" && (
              // `WR-65` (ADR 0327) — الشاشة 06: عددٌ حيٌّ صادقٌ من الخادم، ومهلةٌ ثابتةٌ منه.
              <CircleFirstOption
                language={language}
                checked={circleFirst.checked}
                onChange={circleFirst.set}
                read={circleFirst.read}
              />
            )}
            {offerMode === "open" && (
              // `WR-51` (ADR 0313) — «بدون سعر» لا يعني «بلا مقابل»: لا تبدأ الرحلةُ قبلَ أن يتفقَ الطرفان.
              <p className="qt__open-agreement" role="note">
                {t("rider.quote.offerMode.openAgreement")}
              </p>
            )}

            {/*
             * ## الملاحظةُ أو وصفُ الطرد — بحسبِ الخدمةِ المختارة (`WR-17` · `WR-18`)
             *
             * الخدمةُ معلومةٌ قبلَ النموذج، فلا حقلَ «محايد» ولا تلميحَ «في التوصيل: …». والفارغُ
             * صالحٌ في الخدمتَين، وما كُتِبَ في التوصيلِ يُحاكَمُ في العميلِ ثمَّ في البوّابةِ بالعقدِ نفسِه.
             */}
            <label className="qt__notes-label" htmlFor="qt-notes">
              {t(notesField.label)}
            </label>
            <textarea
              id="qt-notes"
              className="qt__notes"
              value={notes}
              maxLength={RIDE_NOTES_MAX_LENGTH}
              placeholder={t(notesField.placeholder)}
              onChange={(event) => {
                setNotes(event.target.value);
                if (parcelError !== null) setParcelError(null);
                if (notesTooLong) setNotesTooLong(false);
              }}
            />
            {/* الحدُّ يُعرَضُ عدداً لا يُخفى: حقلٌ يقطعُ الكتابةَ صامتاً يُقرأُ عطباً. */}
            <p className="qt__notes-hint">
              {t("rider.quote.notes.limit")
                .replace("{used}", String(notes.trim().length))
                .replace("{max}", String(RIDE_NOTES_MAX_LENGTH))}
            </p>
            {parcelError !== null && (
              <p className="qt__notes-error" role="alert">
                {t(parcelError)}
              </p>
            )}
            {notesTooLong && (
              <p className="qt__notes-error" role="alert">
                {t("rider.quote.notes.tooLong")}
              </p>
            )}

            {/* `ORDER-TERMS-01` — وقتُ الحضورِ يظهرُ على بطاقةِ السائقِ فيُغني عن مفاوضةٍ طويلةٍ. */}
            <fieldset className="qt__pickup">
              <legend className="qt__notes-label">{t("rider.quote.pickup.label")}</legend>
              <label className="qt__pickup-option">
                <input
                  type="radio"
                  name="qt-pickup"
                  checked={pickupMode === "now"}
                  onChange={() => setPickupMode("now")}
                />
                {t("rider.quote.pickup.now")}
              </label>
              <label className="qt__pickup-option">
                <input
                  type="radio"
                  name="qt-pickup"
                  checked={pickupMode === "later"}
                  onChange={() => setPickupMode("later")}
                />
                {t("rider.quote.pickup.later")}
              </label>
              {pickupMode === "later" && form.setPickupDate !== undefined && (
                <input
                  type="date"
                  className="qt__pickup-time"
                  aria-label={t("rider.quote.pickup.date")}
                  value={form.pickupDate ?? ""}
                  min={localDateValue(new Date())}
                  max={lastScheduleDateValue(new Date())}
                  onChange={(event) => {
                    form.setPickupDate?.(event.target.value);
                    setPickupError(false);
                  }}
                />
              )}
              {pickupMode === "later" && (
                <input
                  type="time"
                  className="qt__pickup-time"
                  aria-label={t("rider.quote.pickup.later")}
                  value={pickupClock}
                  onChange={(event) => {
                    setPickupClock(event.target.value);
                    setPickupError(false);
                  }}
                />
              )}
              {pickupMode === "later" && scheduledText !== null && (
                <p className="qt__pickup-moment" role="status">
                  {t("rider.quote.pickup.moment").replace("{moment}", scheduledText)}
                </p>
              )}
              {pickupMode === "later" && (
                <p className="qt__notes-hint">{t("rider.quote.pickup.laterHint")}</p>
              )}
              {pickupError && (
                <p className="qt__notes-error" role="alert">
                  {t("rider.quote.pickup.timeRequired")}
                </p>
              )}
            </fieldset>
          </section>
          {/*
           * ## طريقةُ الدفعِ **قبلَ** زرِّ الإرسالِ لا بعدَه — الخطوةُ ٩ (ADR 0169)
           *
           * يليها تنبيهُ التحويلاتِ المسبقة (`WR-33`) ثمَّ زرُّ الإقرارِ والإرسالِ الواحد، ومنه وحدَه
           * تُسلَّمُ النيّةُ فتُنادي `SearchScreen` الإنشاءَ فورًا. فالبيانُ نفيٌ صريحٌ قبلَه: لا قبضَ ولا
           * حفظَ ولا تحديدَ مبلغٍ من المنصّة — والمبلغُ الذي يكتبُه الراكبُ عرضُه هوَ (`WR-05` · ADR 0264).
           */}
          {/*
           * ## `WR-51` — ملخّصُ ما سيُرسَل، قبلَ الزرِّ مباشرةً
           *
           * الانطلاقُ والوجهةُ والخدمةُ والسعرُ (أو حالُ الاتفاق) والملاحظةُ والوقت — كما سيقرؤها السائق.
           * ولكلٍّ من المكانَين رابطُ تعديلٍ يعودُ إلى شاشتِه لا إلى الرئيسيّة.
           */}
          <section className="qt__summary" aria-labelledby="qt-summary-title">
            <h2 className="qt__subtitle" id="qt-summary-title">
              {t("rider.quote.summary.title")}
            </h2>
            <dl className="qt__summary-list">
              {summary.map((line) => (
                <div key={line.id} className="qt__summary-row" data-summary={line.id}>
                  <dt className="qt__summary-label">{t(line.labelKey)}</dt>
                  <dd className="qt__summary-value">
                    {line.value}
                    {line.id === "pickup" ? (
                      <button
                        type="button"
                        className="qt__summary-edit"
                        onClick={() => setPickingPickup(true)}
                      >
                        {t("rider.quote.summary.edit")}
                      </button>
                    ) : null}
                    {line.id === "destination" && onEditDestination !== undefined ? (
                      <button
                        type="button"
                        className="qt__summary-edit"
                        onClick={() => onEditDestination()}
                      >
                        {t("rider.quote.summary.edit")}
                      </button>
                    ) : null}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="qt__payment" aria-label={t("rider.quote.payment.title")}>
            <h2 className="qt__subtitle">{t("rider.quote.payment.title")}</h2>
            <p className="qt__payment-line">{t("rider.quote.payment.direct")}</p>
            {/* `WR-51` — التفاصيلُ باقيةٌ نصّاً كما هي، مطويّةً تحتَ سطرٍ واحدٍ كي لا تُشتِّت. */}
            <details className="qt__terms-more">
              <summary className="qt__terms-more-title">{t("rider.quote.terms.more")}</summary>
              <p className="qt__payment-line">{t("rider.quote.payment.noCustody")}</p>
              <p className="qt__payment-line">{t("rider.quote.payment.noAmount")}</p>
            </details>
          </section>
          {onRequest !== undefined && <PrepayWarningNotice language={language} />}
          {onRequest !== undefined && (
            <GuideArrow
              active={quoteStep === "submit"}
              label={t("rider.quote.guide.submit")}
              jumpLabel={nextLabel}
              scrollOnShow={false}
            >
              <button
                type="button"
                className="qt__submit"
                disabled={chosen === null || manualPickup === null || sending}
                data-nudge="rider-quote-submit"
                data-nudge-kind="step"
                data-nudge-delay="25000"
                data-nudge-label={t("guide.nudge.sendRequest")}
                aria-busy={sending}
                onClick={submit}
              >
                {t(sending ? "rider.quote.sending" : "rider.quote.prepay.confirm")}
              </button>
            </GuideArrow>
          )}
        </>
      )}
    </div>
  );
}
