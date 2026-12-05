/**
 * الغرض: منافذُ منظومةِ الإحالاتِ والتسويقِ بالعمولةِ — الواجهةُ التي تعرفُها طبقةُ
 *   التطبيقِ، ومنفَّذُها في `infrastructure/referral/referral-store.ts` الذي لا يفعلُ
 *   شيئاً غيرَ نداءِ دوالِّ القاعدةِ الذرّيّةِ (`20261110120100_referral_functions.sql`).
 *   القاعدةُ هي مصدرُ الحقيقةِ الوحيدُ: لا عدِّ طلباتٍ ولا تثبيتِ إسنادٍ ولا دفترِ
 *   عمولاتٍ خارجَ معاملاتِها (`ADR 0005` · القاعدة 0.5).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/application/referral
 * يُتوقع أن يستخدمه لاحقاً: خطّافاتُ التسجيلِ واكتمالِ الطلبِ (`hooks.ts`) ·
 *   لوحاتُ المسوّقِ (`marketer-panel.ts`) · مساراتُ الإدارةِ (`admin.ts`) ·
 *   `apps/gateway/src/routes/referral.ts`
 */

import type { Result } from "../../shared/result/index.ts";
import type { PortFailureError } from "../ports/index.ts";

/** قناةُ أولِ لمسةٍ — تُخزَّنُ في `referral_visits.channel` وتُقرأُ عندَ التثبيتِ. */
export type ReferralChannel = "landing" | "bot_driver" | "bot_rider" | "miniapp_direct";

export type ReferralKind = "driver" | "customer";

export interface ResolvedReferralCode {
  readonly ok: true;
  readonly code: string;
  readonly cityId: string;
  readonly marketerId: string;
  readonly kind: "driver" | "independent";
  readonly displayName: string;
}

export type ResolveCodeFailure = "CODE_NOT_FOUND" | "MARKETER_SUSPENDED" | "STORE_ERROR";

export interface MarketerLedgerSummary {
  readonly pending: number;
  readonly underReview: number;
  readonly approved: number;
  readonly paid: number;
  readonly reversed: number;
  readonly rejected: number;
  readonly currency: string;
}

export interface MarketerAudienceBreakdown {
  readonly total: number;
  readonly qualified: number;
  readonly inProgress: number;
  readonly noCompletedOrders: number;
  readonly paidSubscribers?: number;
}

export interface MarketerSummary {
  readonly ok: true;
  readonly code: string;
  readonly marketerKind: "driver" | "independent";
  readonly visits: {
    readonly total: number;
    readonly uniqueVisitors: number;
    readonly withoutRegistration: number;
  };
  readonly registrations: number;
  readonly drivers: MarketerAudienceBreakdown;
  readonly customers: MarketerAudienceBreakdown;
  readonly paidDrivers: number;
  readonly ledger: MarketerLedgerSummary;
}

export interface MarketerReferralItem {
  readonly kind: ReferralKind;
  readonly displayName: string;
  readonly completedOrders: number;
  readonly requiredOrders: number;
  readonly qualified: boolean;
  readonly paidSubscriber: boolean;
  readonly attributedAt: string;
}

/** نتيجةُ تثبيتِ الإسنادِ — الأسبابُ التي يُبنى عليها قرارُ العميلِ لا نصوصُ القاعدةِ. */
export type BindOutcome =
  | { readonly bound: true; readonly marketerId: string; readonly code: string }
  | {
      readonly bound: false;
      readonly reason:
        | "ALREADY_ATTRIBUTED"
        | "SELF_REFERRAL"
        | "NO_PENDING_REFERRAL"
        | "CODE_NO_LONGER_VALID";
    };

export interface DriverMarketerProvision {
  readonly ok: true;
  readonly created: boolean;
  readonly marketerId: string;
  readonly code: string | null;
}

export interface IndependentMarketerRegistration {
  readonly ok: true;
  readonly created: boolean;
  readonly marketerId: string;
  readonly code: string | null;
  /** `WR-48`: ثُبِّتَت علاقةُ استقطابٍ لحظةَ الإنشاءِ (دعوةٌ صالحةٌ سابقةٌ للتسجيل). */
  readonly recruited?: boolean;
}

// ---------------------------------------------------------------------------
// `WR-48` — استقطابُ المسوّقين (Partner-to-Partner)
// ---------------------------------------------------------------------------

/** نتيجةُ تسجيلِ زيارةِ رابطِ استقطابٍ من بوتِ الشركاء. */
export interface RecruitStartOutcome {
  readonly deduplicated: boolean;
  /** صاحبُ الهويّةِ هوَ صاحبُ الكودِ نفسُه (فتحَ رابطَه) — لا علاقةَ تُثبَّت. */
  readonly self: boolean;
  /** صاحبُ الهويّةِ مسوّقٌ قائمٌ — لا يُستقطَبُ ثانيةً (الزيارةُ للتحليلِ وحدَه). */
  readonly alreadyMarketer: boolean;
}

export type RecruitProgress = "none" | "in_progress" | "completed";

export type CommissionStatus =
  | "pending"
  | "under_review"
  | "approved"
  | "payable"
  | "paid"
  | "reversed"
  | "rejected";

/** صفُّ مسوّقٍ مستقطَبٍ في لوحةِ صاحبِ الدعوةِ — اسمٌ أوّلٌ ورمزُ شريكٍ فقط. */
export interface RecruitItem {
  readonly displayName: string;
  readonly partnerCode: string;
  readonly qualifiedDrivers: number;
  readonly qualifiedCustomers: number;
  readonly qualifiedTotal: number;
  readonly required: number;
  readonly progress: RecruitProgress;
  readonly recruitActive: boolean;
  readonly rewardStatus: CommissionStatus | null;
  readonly joinedAt: string;
}

/** قسمُ «استقطب مسوّقين واربح» — عدّاداتٌ يحسبُها الخادمُ وحدَه. */
export interface RecruitmentPanel {
  readonly code: string;
  readonly required: number;
  readonly reward: number;
  readonly opened: number;
  readonly stats: {
    readonly registered: number;
    readonly approved: number;
    readonly started: number;
    readonly zeroQualified: number;
    readonly inProgress: number;
    readonly completed: number;
  };
  readonly rewards: {
    readonly dueCount: number;
    readonly dueAmount: number;
    readonly paidCount: number;
    readonly paidAmount: number;
    readonly currency: string;
  };
  readonly items: readonly RecruitItem[];
}

export type IndependentRegistrationFailure =
  | "NAME_INVALID"
  | "EMAIL_INVALID"
  | "PHONE_INVALID"
  | "CITY_NOT_AVAILABLE"
  | "ALREADY_REGISTERED"
  | "STORE_ERROR";

/**
 * المنفذُ الكاملُ لمنظومةِ الإحالاتِ. كلُّ عمليّةٍ حرجةٍ هنا سطرٌ واحدٌ إلى دالّةِ
 * قاعدةٍ ذرّيّةٍ — لا منطقَ يحاكيها في TypeScript.
 */
export interface ReferralStore {
  /** تحقُّقُ كودٍ قبلَ عرضِ أيِّ شيءٍ في صفحةِ الهبوطِ أو لوحةِ المسوّقِ. */
  resolveCode(code: string): Promise<Result<ResolvedReferralCode | null, ResolveCodeFailure>>;
  /** زيارةٌ تحليليّةٌ من صفحةِ الهبوطِ — لا إسنادَ فيها ولا مكافأة. */
  recordVisit(input: {
    readonly code: string;
    readonly channel: ReferralChannel;
    readonly target: "driver" | "customer" | null;
    readonly visitorHash: string | null;
    readonly telegramId: string | null;
    readonly campaignKey: string | null;
  }): Promise<Result<boolean, "STORE_ERROR">>;
  /** بدءٌ من رابطٍ عميقٍ (`/start ref_CODE` أو `startapp`) — لمسةُ الإسنادِ الأولى. */
  recordStart(input: {
    readonly telegramId: string;
    readonly code: string;
    readonly channel: ReferralChannel;
    readonly campaignKey: string | null;
  }): Promise<Result<boolean, "CODE_NOT_FOUND" | "MARKETER_SUSPENDED" | "STORE_ERROR">>;
  /**
   * تثبيتُ الإسنادِ عندَ التسجيلِ (First-Touch) — يُنادى بعدَ نجاحِ التسجيلِ فقط،
   * وإخفاقُه لا يُفشِلُ التسجيلَ أبداً (خطّافٌ لا شرطُ استخدامٍ).
   */
  bindUser(input: {
    readonly telegramId: string;
    readonly kind: ReferralKind;
    readonly source: ReferralChannel;
    readonly campaignKey: string | null;
  }): Promise<Result<BindOutcome, "USER_NOT_FOUND" | "KIND_INVALID" | "STORE_ERROR">>;
  /** تزويدُ سائقٍ برابطِ إحالتِهِ فورَ تسجيلِهِ — Idempotent. */
  ensureDriverMarketer(
    driverId: string,
  ): Promise<
    Result<DriverMarketerProvision, "DRIVER_NOT_FOUND" | "USER_NOT_FOUND" | "STORE_ERROR">
  >;
  /**
   * تزويدُ سائقٍ برابطِ إحالتِهِ **من هويّةِ تيليجرام** — للسائقينَ المسجَّلينَ
   * قبلَ المنظومةِ: أوّلُ فتحٍ للوحةِ يُنشئُ سجلَّ الشريكِ إن كانَ سائقاً. Idempotent،
   * و`null` لمن ليسَ سائقاً (لا خطأ: الاستمارةُ المستقلّةُ مسارٌ آخر).
   */
  ensureDriverMarketerByTelegram(
    telegramId: string,
  ): Promise<Result<DriverMarketerProvision | null, "STORE_ERROR">>;
  /** احتسابُ طلبٍ مكتملٍ للطرفَينِ المُحالَينِ — إثباتٌ لكلِّ (إسنادٍ، طلبٍ). */
  recordCompletedOrder(
    orderId: string,
  ): Promise<Result<readonly unknown[], "ORDER_NOT_FOUND" | "ORDER_NOT_COMPLETED" | "STORE_ERROR">>;
  /** ملخّصُ مسوّقٍ للوحةِهِ — أو `null` لمن لا سجلَّ تسويقيَّ له. */
  marketerSummary(
    marketerTelegramId: string,
  ): Promise<Result<MarketerSummary | null, "STORE_ERROR">>;
  /** قائمةُ إحالاتِ مسوّقٍ — بياناتٌ محدودةٌ تحترمُ الخصوصيّةَ. */
  marketerReferrals(input: {
    readonly marketerTelegramId: string;
    readonly kind: ReferralKind;
    readonly limit: number;
    readonly offset: number;
  }): Promise<Result<readonly MarketerReferralItem[], "KIND_INVALID" | "STORE_ERROR">>;
  /** تسجيلُ مسوّقٍ مستقلٍّ من لوحةِ الشركاءِ. */
  registerIndependentMarketer(input: {
    readonly telegramId: string;
    readonly cityId: string;
    readonly fullName: string;
    readonly email: string | null;
    readonly phone: string | null;
  }): Promise<Result<IndependentMarketerRegistration, IndependentRegistrationFailure>>;
  /**
   * `WR-48`: زيارةُ رابطِ استقطابِ مسوّقٍ (`/start partner_CODE` في بوتِ الشركاء) —
   * هويّةُ تيليجرامَ منَ التحديثِ الموثَّقِ أو منَ الجلسةِ الموقَّعة، لا منَ الجسم.
   */
  recordRecruitStart(input: {
    readonly telegramId: string;
    readonly code: string;
    readonly campaignKey: string | null;
  }): Promise<Result<RecruitStartOutcome, "CODE_NOT_FOUND" | "MARKETER_SUSPENDED" | "STORE_ERROR">>;
  /** `WR-48`: قسمُ الاستقطابِ في لوحةِ الشريكِ — أو `null` لمن لا سجلَّ تسويقيَّ له. */
  marketerRecruitment(input: {
    readonly marketerTelegramId: string;
    readonly limit: number;
    readonly offset: number;
  }): Promise<Result<RecruitmentPanel | null, "STORE_ERROR">>;
}

export type { PortFailureError };
