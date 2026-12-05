/**
 * الغرض: نموذجُ عرضِ البحثِ — دالّاتٌ نقيّةٌ تُحوِّلُ ردَّ الخادمِ إلى مفاتيحِ
 *   نصٍّ وأعدادٍ، بلا JSX وبلا شبكةٍ (البند `F2-05` · القسم 9.11).
 * الحالة: منفَّذٌ فعليّاً — البند `F2-05`.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/search
 * يُستخدم من: `SearchScreen.tsx`، ويُقاسُ مباشرةً في `tests/unit`.
 * يُتوقع أن يستخدمه لاحقاً: شاشةُ `F2-06` تُعيدُ استعمالَ `rideStatusKey`
 *   و`elapsedText` حرفاً ولا تكتبُ لهما بديلاً.
 *
 * ## لماذا المدّةُ تُحسَبُ من ختمِ الميلادِ لا من فتحِ الشاشةِ
 *
 * راكبٌ أغلقَ التطبيقَ ثمَّ عادَ بعدَ سبعِ دقائقَ **يجبُ أن يرى سبعاً**. وعدّادٌ
 * يبدأُ عندَ التركيبِ يُريهِ صفراً، فيُصدِّقُ أنَّ البحثَ بدأَ الآنَ، فينتظرُ مرّتَينِ.
 * فالحسابُ ههنا `now - createdAt`، ويُصحَّحُ عندَ كلِّ قراءةٍ بـ`elapsedSeconds`
 * الذي تقيسُه القاعدةُ — لأنَّ ساعةَ الجهازِ قد تكونُ منحرفةً.
 *
 * ## ولماذا الصفرُ نصٌّ خاصٌّ لا رقمٌ في قالبٍ
 *
 * «بُلِّغَ 0 سائقينَ» يُقرأُ عطباً؛ و«لم يُبلَّغْ سائقٌ بعدُ» يُقرأُ **حقيقةً**.
 * والحقيقةُ هيَ المطلوبُ: `ADR 0023` يقولُ إنَّ الصمتَ ليسَ رفضاً، فلا يُخفى
 * الصفرُ ولا يُجمَّلُ بعبارةٍ توهِمُ حركةً لم تحدثْ.
 *
 * ## وما لا يفعلُه هذا المِلفُّ عن قصدٍ
 *
 *   ــ **لا يعرفُ سعراً ولا عقوبةَ إلغاءٍ**: `cancellableWithoutPenalty` رايةٌ
 *      تُقرأُ ولا تُفسَّرُ مالاً (`ADR 0039` §٤ · `م13-7`).
 *   ــ **لا يخترعُ حالةً**: حالةٌ لا يعرفُها تُعرَضُ مفتاحاً عامّاً لا رمزاً خاماً.
 *   ــ **لا يقرِّرُ نهايةَ البحثِ من عدّادٍ**: النهايةُ حالةُ الرحلةِ في القاعدةِ.
 *   ــ **لا يُصيغُ نصّاً**: مفاتيحٌ وأعدادٌ، والنصُّ في `packages/shared/i18n`.
 */

import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-views.ts";
import {
  elapsedSecondsSince,
  isRideStatus,
} from "../../../../../../packages/domain/transport/ride-request.ts";
import { formatPickupMoment } from "../../../../../../packages/shared/order-terms/index.ts";

/** حالةُ الرحلةِ ⇒ مفتاحُ نصٍّ. وما لا يُعرَفُ يُقالُ عامّاً لا خاماً. */
export function rideStatusKey(status: string): string {
  return isRideStatus(status) ? `rider.search.status.${status}` : "rider.search.status.unknown";
}

const PHASE_KEYS: Readonly<Record<string, string>> = {
  silent: "rider.search.phase.silent",
  announced: "rider.search.phase.announced",
  widened: "rider.search.phase.widened",
  escalated: "rider.search.phase.escalated",
  assigned: "rider.search.phase.assigned",
  closed: "rider.search.phase.closed",
};

/**
 * `WR-22` (ADR 0276) — انتهى الطلبُ دونَ رحلة (`failed` بانتهاءِ البحث، أو `cancelled`): لا شيءَ
 * يُنتظَرُ في هذه الشاشة، فيُعطى الراكبُ بابَ الرجوعِ ليطلبَ من جديد بدلَ شاشةٍ بلا مخرج.
 */
export function searchEndedWithoutRide(status: string): boolean {
  return status === "failed" || status === "cancelled";
}

export function searchPhaseKey(phase: string): string {
  return PHASE_KEYS[phase] ?? "rider.search.phase.unknown";
}

/**
 * سطرُ المبلَّغينَ: مفتاحٌ وعددٌ. والصفرُ **مفتاحٌ آخرُ** لا قيمةٌ في القالبِ.
 */
export interface NotifiedLine {
  readonly key: string;
  readonly count: number;
}

export function notifiedLine(count: number): NotifiedLine {
  if (!Number.isFinite(count) || count <= 0) return { key: "rider.search.notified.zero", count: 0 };
  return { key: "rider.search.notified.count", count: Math.trunc(count) };
}

/**
 * نصُّ المدّةِ: دقائقُ وثوانٍ، ومفتاحٌ يختلفُ بينَ ما دونَ الدقيقةِ وما فوقَها كي
 * لا يُقالَ «0 دقيقة و9 ثوانٍ» في أوّلِ لحظةٍ.
 */
export interface ElapsedText {
  readonly key: string;
  readonly minutes: number;
  readonly seconds: number;
}

export function elapsedText(totalSeconds: number): ElapsedText {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.trunc(totalSeconds) : 0;
  const minutes = Math.trunc(safe / 60);
  const seconds = safe % 60;
  return {
    key: minutes === 0 ? "rider.search.elapsedSeconds" : "rider.search.elapsedMinutes",
    minutes,
    seconds,
  };
}

/**
 * المدّةُ المعروضةُ = **ما قاسَته القاعدةُ عندَ القراءةِ** + ما مضى من ثوانٍ على
 * الجهازِ بعدَ تلكَ القراءةِ. ولا تُحسَبُ من ختمِ الميلادِ مطروحاً من ساعةِ
 * الجهازِ مباشرةً: الساعتانِ قد تختلفانِ بدقائقَ، فيُعرَضُ للراكبِ انتظارٌ لم
 * يحدثْ (أو صفرٌ بعدَ سبعِ دقائقَ). والفارقُ المحليُّ **فرقُ لحظتَينِ من الساعةِ
 * نفسِها**، فانحرافُها يُلغي نفسَه.
 *
 * وختمُ الميلادِ يبقى حكماً احتياطيّاً لِما قبلَ أوّلِ قراءةٍ (لحظةُ الإنشاءِ).
 */
export function elapsedSecondsFor(input: {
  readonly serverElapsedSeconds: number;
  readonly measuredAtMs: number;
  readonly nowMs: number;
}): number {
  const base =
    Number.isFinite(input.serverElapsedSeconds) && input.serverElapsedSeconds > 0
      ? Math.trunc(input.serverElapsedSeconds)
      : 0;
  return base + elapsedSecondsSince(input.measuredAtMs, input.nowMs);
}

/**
 * المدّةُ قبلَ أوّلِ قراءةٍ — من ختمِ الإنشاءِ الذي أعادَه الإنشاءُ نفسُه. تُستعمَلُ
 * لحظةً واحدةً ثمَّ يحكمُ قياسُ القاعدةِ.
 */
export function elapsedSecondsFromBirth(createdAtMs: number, nowMs: number): number {
  return elapsedSecondsSince(createdAtMs, nowMs);
}

const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  INVALID_POINT: "rider.search.refused.invalidPoint",
  CITY_HAS_NO_SERVICE_AREA: "rider.search.refused.noServiceArea",
  CITY_NOT_ACTIVE: "rider.search.refused.cityNotActive",
  ORIGIN_OUTSIDE_SERVICE_AREA: "rider.search.refused.originOutside",
  DESTINATION_OUTSIDE_SERVICE_AREA: "rider.search.refused.destinationOutside",
  SERVICE_NOT_AVAILABLE_IN_CITY: "rider.search.refused.serviceUnavailable",
  IDEMPOTENCY_KEY_REQUIRED: "rider.search.refused.keyRequired",
  IDEMPOTENCY_KEY_TOO_LONG: "rider.search.refused.keyTooLong",
  NOTES_TOO_LONG: "rider.search.refused.notesTooLong",
  ACTIVE_RIDE_EXISTS: "rider.search.refused.activeRide",
};

export function rideRefusalKey(code: string): string {
  return REFUSAL_KEYS[code] ?? "rider.search.refused.unknown";
}

const SEARCH_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  INVALID_ORDER_ID: "rider.search.read.invalidId",
  ORDER_NOT_FOUND: "rider.search.read.notFound",
};

export function searchRefusalKey(code: string): string {
  return SEARCH_REFUSAL_KEYS[code] ?? "rider.search.read.unknown";
}

const CANCEL_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  INVALID_ORDER_ID: "rider.search.cancel.invalidId",
  ORDER_NOT_FOUND: "rider.search.cancel.notFound",
  /** «تأخَّرتَ» لا «لا تملكُها»: الفرقُ يُقرأُ فعلاً مختلفاً من الراكبِ. */
  ORDER_NOT_CANCELLABLE: "rider.search.cancel.notCancellable",
};

export function cancelRefusalKey(code: string): string {
  return CANCEL_REFUSAL_KEYS[code] ?? "rider.search.cancel.unknown";
}

const ERROR_KEYS: Readonly<Record<string, string>> = {
  SESSION_REQUIRED: "rider.search.error.session",
  SESSION_INVALID: "rider.search.error.session",
  SESSION_EXPIRED: "rider.search.error.session",
  SESSION_NOT_AVAILABLE: "rider.search.error.unavailable",
  MALFORMED: "rider.search.error.malformed",
  INVALID_JSON: "rider.search.error.malformed",
  PAYLOAD_TOO_LARGE: "rider.search.error.malformed",
  UNKNOWN_SERVICE: "rider.search.error.unknownService",
  NOTES_TOO_LONG: "rider.search.refused.notesTooLong",
  IDEMPOTENCY_KEY_REQUIRED: "rider.search.refused.keyRequired",
  IDEMPOTENCY_KEY_INVALID: "rider.search.refused.keyTooLong",
  ACCOUNT_NOT_FOUND: "rider.search.error.account",
  RIDER_NOT_REGISTERED: "rider.search.error.notRegistered",
  RIDE_STORE_NOT_AVAILABLE: "rider.search.error.unavailable",
  // `WR-33` — طلبٌ وصلَ الخادمَ بلا إقرارِ تنبيهِ التحويلاتِ المسبقة (نسخةٌ قديمةٌ من الواجهة مثلًا).
  PREPAY_WARNING_ACK_REQUIRED: "rider.search.error.prepayAck",
  /**
   * `WR-06` — رفضٌ يُصلِحُه الراكبُ يُقالُ بسببِه. كانت هذه الرموزُ تسقطُ إلى «الخدمة غير متاحة»
   * فيظنُّ الراكبُ عطلًا وهوَ مبلغٌ أو وصفٌ أو مكانٌ أو وقتٌ يُصحَّح.
   */
  OFFER_MODE_INVALID: "rider.search.error.offerInvalid",
  OFFER_AMOUNT_REQUIRED: "rider.search.error.offerRequired",
  OFFER_AMOUNT_INVALID: "rider.search.error.offerInvalid",
  OFFER_AMOUNT_UNEXPECTED: "rider.search.error.offerInvalid",
  PARCEL_DESCRIPTION_INVALID: "rider.search.error.parcelInvalid",
  PLACE_INVALID: "rider.search.error.placeInvalid",
  PLACE_LINK_UNSUPPORTED: "rider.search.error.placeLink",
  PLACE_NOTES_TOO_LONG: "rider.search.error.placeNotes",
  PLACE_POINT_UNRELIABLE: "rider.search.error.placePoint",
  PICKUP_AT_INVALID: "rider.search.error.pickupAt",
};

export function rideErrorKey(code: string): string {
  return ERROR_KEYS[code] ?? "rider.search.error.unavailable";
}

/**
 * وهل تُعادُ المحاولةُ؟ لا تُعادُ لعطبِ عقدٍ ولا لجلسةٍ ساقطةٍ ولا لحسابٍ ناقصٍ:
 * إعادةُ نداءٍ يُرفَضُ حتماً تُشغِلُ الراكبَ بما لا يتغيَّرُ.
 */
export function isRetryableRideError(code: string): boolean {
  return (
    code === "SESSION_NOT_AVAILABLE" || code === "RIDE_STORE_NOT_AVAILABLE" || code === "HTTP_ERROR"
  );
}

/**
 * مفتاحُ التكرارِ — يُولَّدُ **مرّةً لكلِّ نيّةِ طلبٍ** ويُعادُ في كلِّ محاولةٍ.
 * وشكلُه يُوافقُ ما يقبلُه النطاقُ حرفاً (`[A-Za-z0-9._:-]` وطولٌ ≥ 8)، وأصلُه
 * `crypto.randomUUID` حيثُ وُجِدَ — ولا يُشتقُّ من الوقتِ وحدَه: ضغطتانِ في
 * مِلّي ثانيةٍ واحدةٍ تُنتِجانِ المفتاحَ نفسَه فتُفقَدُ رحلةٌ قُصِدَتْ.
 */
export function newIdempotencyKey(random: () => string = defaultRandom, scope = "ride"): string {
  // **النطاقُ وسيطٌ لا نسخةٌ ثانيةٌ من الدالّةِ**: مفتاحُ اللاتكرارِ واحدٌ في
  // العميلِ كلِّه (`ADR 0043`)، وأوَّلُ مَن نسخَه لنفسِه نسخَ معه بديلَ بيئةٍ
  // بلا `crypto` — فيصيرُ في الشاشتَينِ حكمانِ للعشوائيّةِ يتفارقانِ.
  return `${scope}:${random()}`;
}

function defaultRandom(): string {
  const source = globalThis.crypto;
  if (source !== undefined && typeof source.randomUUID === "function") return source.randomUUID();
  // بديلٌ لبيئةٍ بلا `crypto`: عشوائيٌّ مضاعفٌ معَ الوقتِ، لا الوقتُ وحدَه.
  const noise = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `${Date.now().toString(36)}.${noise}`;
}

/**
 * `WR-06` — لحظةُ المجدولِ نصًّا بيومِها («1:30 م»، «غدًا 1:30 م»، «15/10 1:30 م») بتوقيتِ الرياض،
 * بالقاعدةِ نفسِها التي يكتبُ بها البوتُ رسائلَه (`formatPickupMoment`). ولحظةٌ لا تُقرأُ ⇒ `null`
 * فلا يُرسَمُ سطرٌ يُوهمُ موعدًا.
 */
export function scheduledMomentText(
  t: (key: string) => string,
  iso: string | null | undefined,
  nowMs: number,
): string | null {
  if (iso === null || iso === undefined) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const keys: Readonly<Record<string, string>> = {
    "common.time_am": "rider.search.scheduled.am",
    "common.time_pm": "rider.search.scheduled.pm",
    "common.tomorrow_at": "rider.search.scheduled.tomorrow",
    "common.date_at": "rider.search.scheduled.date",
  };
  return formatPickupMoment(at, nowMs, (key, params) => {
    let text = t(keys[key] ?? key);
    for (const [name, value] of Object.entries(params ?? {})) {
      text = text.replace(`{${name}}`, String(value));
    }
    return text;
  });
}

// ─── `WR-51` (ADR 0313) — عنوانُ الحالةِ الصادق، ورقمُ الطلب، وعمرُ آخرِ قراءة ───────────

/**
 * عنوانُ شاشةِ الانتظارِ **بما حدثَ فعلاً** لا بما يُرجى: لا يُقالُ «يبحث عن سائق» قبلَ أن يبدأَ
 * التوزيعُ. قبلَ أوّلِ قراءةٍ ⇒ «سُجِّل الطلب»؛ و`silent` ⇒ «جارٍ إرسالُه للسائقين»؛ وما بعدَ الإعلانِ
 * ⇒ «أُرسِل، بانتظارِ قبولِ سائق»؛ وغيرُ البحثِ يُقالُ بحالتِه كما كانَ (`rideStatusKey`).
 */
export function searchHeadlineKey(
  view: { readonly status: string; readonly phase: string } | null,
): string {
  if (view === null) return "rider.search.headline.registered";
  if (view.status !== "searching") return rideStatusKey(view.status);
  switch (view.phase) {
    case "silent":
      return "rider.search.headline.dispatching";
    case "announced":
    case "widened":
      return "rider.search.headline.awaiting";
    case "escalated":
      return "rider.search.headline.escalated";
    default:
      return "rider.search.headline.registered";
  }
}

/**
 * رقمٌ مرجعيٌّ قصيرٌ يقرؤه الراكبُ للدعم — **مشتقٌّ** من معرّفِ الطلبِ الذي أعادَه الخادمُ (فلا يُولَدُ
 * قبلَ تأكيدِ الإنشاء)، وبادئتُه تكفي للبحثِ عنه. معرّفٌ بلا محارفَ صالحةٍ ⇒ `null` فلا يُعرَضُ سطرٌ.
 */
export function orderReference(orderId: string): string | null {
  const clean = orderId.replace(/[^0-9a-zA-Z]/g, "").toUpperCase();
  if (clean.length < 8) return clean.length === 0 ? null : clean;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
}

/** عمرُ آخرِ قراءةٍ ناجحةٍ بالثواني — لا سالبَ إن تقدّمَت ساعةُ القياسِ على ساعةِ الرسم. */
export function secondsSinceReading(measuredAtMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - measuredAtMs) / 1000));
}

/**
 * سطرُ «آخر تحديث» — ثوانٍ ثمَّ دقائق. يُعرَضُ دائماً بجوارِ الحالةِ كي لا تُقرأَ لقطةٌ قديمةٌ حاضراً.
 */
export function lastUpdateText(
  t: (key: string) => string,
  measuredAtMs: number,
  nowMs: number,
): string {
  const seconds = secondsSinceReading(measuredAtMs, nowMs);
  if (seconds < 5) return t("rider.search.updated.justNow");
  if (seconds < 60) return t("rider.search.updated.seconds").replace("{seconds}", String(seconds));
  return t("rider.search.updated.minutes").replace("{minutes}", String(Math.floor(seconds / 60)));
}
