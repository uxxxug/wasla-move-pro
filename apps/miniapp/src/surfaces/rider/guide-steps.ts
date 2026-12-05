/**
 * الغرض: «ما الخطوةُ التاليةُ؟» — البند `WR-44`. لكلِّ شاشةٍ من شاشاتِ الطلبِ دالّةٌ نقيّةٌ تقرأُ
 *   حالتَها وتُسمّي **هدفاً واحداً** يشيرُ إليه السهمُ (`GuideArrow`)، أو `null` إذا لم يكنْ
 *   هناك ما يُضغَطُ بعدُ (بحثٌ جارٍ، مصادقةٌ جاريةٌ، رفضٌ يُشرَحُ). سهمٌ واحدٌ في كلِّ لحظةٍ: سهمانِ
 *   يُربكانِ مَن جاءَ السهمُ ليرشدَه.
 * الحالة: منفّذ فعلياً — البند `WR-44`.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider
 * يُستخدم من: `DestinationScreen.tsx` · `HomeScreen.tsx` · `QuoteScreen.tsx`.
 */

/** أهدافُ شاشةِ الوجهة/الالتقاط/الاستلام/التسليم. */
export type DestinationGuideTarget = "typeHere" | "pickResult" | "useMap" | "ack" | "confirm";

export interface DestinationGuideInput {
  /** نافذةُ «حدِّد على الخريطة» مفتوحةٌ — لها سهمُها الخاصُّ داخلَها. */
  readonly mapOpen: boolean;
  /** هل في الحقلِ ما يكفي للبحث (حرفانِ فأكثر)؟ */
  readonly searchable: boolean;
  readonly searchKind: "idle" | "searching" | "ready" | "rejected";
  readonly resultCount: number;
  readonly pickKind: "none" | "resolving" | "accepted" | "refused" | "location_refused";
  /**
   * مانعُ التأكيدِ مُصنَّفاً: `none` الزرُّ مُتاح، `ack` ينتظرُ إقرارَ الراكبِ بقراءةٍ خشنة، و`other`
   * مانعٌ آخرُ يُشرَحُ نصّاً. (تصنيفٌ لا مفتاحُ ترجمةٍ: هذا الملفُّ يُحزَمُ مع الرئيسيّةِ أيضاً،
   * ومفاتيحُ جزءِ الوجهةِ لا تُذكَرُ خارجَه — F1-09 · D-33.)
   */
  readonly blocker: "none" | "ack" | "other";
}

export function destinationGuideStep(input: DestinationGuideInput): DestinationGuideTarget | null {
  if (input.mapOpen) return null;
  if (input.pickKind === "accepted") {
    if (input.blocker === "none") return "confirm";
    return input.blocker === "ack" ? "ack" : null;
  }
  if (input.pickKind === "resolving" || input.pickKind === "refused") return null;
  if (input.searchKind === "ready") return input.resultCount > 0 ? "pickResult" : "useMap";
  if (input.searchKind === "searching" || input.searchKind === "rejected") return null;
  // لا بحثَ بعدُ: إمّا لم يكتبْ شيئاً، أو رُفِضَ موقعُه — فالحقلُ هوَ الطريقُ في الحالتَين.
  return input.searchable ? null : "typeHere";
}

/** أهدافُ الشاشةِ الرئيسيّة: الحقلُ ثمَّ زرُّ «التالي». */
export type HomeGuideTarget = "type" | "go";

export function homeGuideStep(input: { readonly submittable: boolean }): HomeGuideTarget {
  return input.submittable ? "go" : "type";
}

/** أهدافُ نموذجِ الطلب: نقطةُ الالتقاطِ ثمَّ المبلغُ (إن لزمَ) ثمَّ زرُّ الإرسال. */
export type QuoteGuideTarget = "pickup" | "offer" | "submit";

export interface QuoteGuideInput {
  /** الخدمةُ معروفةٌ — وإلّا فسؤالُ الخدمةِ أوّلاً وله واجهتُه. */
  readonly serviceChosen: boolean;
  readonly pickupChosen: boolean;
  readonly offerRequired: boolean;
  readonly offerText: string;
  /** يمكنُ إرسالُ الطلبِ من هذه الشاشة (`onRequest` مُمرَّر). */
  readonly canRequest: boolean;
}

export function quoteGuideStep(input: QuoteGuideInput): QuoteGuideTarget | null {
  if (!input.canRequest || !input.serviceChosen) return null;
  if (!input.pickupChosen) return "pickup";
  if (input.offerRequired && input.offerText.trim() === "") return "offer";
  return "submit";
}
