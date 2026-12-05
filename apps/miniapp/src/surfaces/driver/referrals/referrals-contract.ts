/**
 * الغرض: شكلُ ردَّي لوحةِ المسوّقِ كما يقرؤهما العميلُ — أنواعٌ لا منطقٌ.
 * الحالة: منفّذٌ فعليّاً.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/referrals
 * يُستخدم من: `referrals-api.ts` · `referrals-view.ts` · `ReferralsScreen.tsx`
 * الحاكم: docs/adr/0094-project-independence.md
 *
 * ## وما لا يصفُه هذا الملفُّ عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا هويّةَ مسوّقٍ**: الرمزُ والملخّصُ يُقرآنِ بجلسةِ السائقِ الموقَّعةِ.
 *   ــ **لا بياناتِ مسوّقٍ آخرَ**: لوحُ السائقِ وحدَه.
 *   ــ **لا تفاصيلَ ماليّةً إداريّةً**: الدفترُ ملخّصٌ لا كشفُ بنودٍ.
 */

export interface ApiReferralVisits {
  readonly total: number;
  readonly uniqueVisitors: number;
  readonly withoutRegistration: number;
}

export interface ApiReferralAudienceBreakdown {
  readonly total: number;
  readonly qualified: number;
  readonly inProgress: number;
  readonly noCompletedOrders: number;
}

export interface ApiReferralLedgerSummary {
  readonly pending: number;
  readonly underReview: number;
  readonly approved: number;
  readonly paid: number;
  readonly reversed: number;
  readonly rejected: number;
  readonly currency: string;
}

export interface ApiReferralMarketerSummary {
  readonly ok: true;
  readonly code: string;
  readonly marketerKind: "driver" | "independent";
  readonly visits: ApiReferralVisits;
  readonly registrations: number;
  readonly drivers: ApiReferralAudienceBreakdown;
  readonly customers: ApiReferralAudienceBreakdown;
  readonly paidDrivers: number;
  readonly ledger: ApiReferralLedgerSummary;
}

export interface ApiReferralLinks {
  readonly unified: string;
  readonly customerDirect: string;
  readonly driverDirect: string;
  readonly miniappCustomer: string;
}

export interface ApiReferralPanelResponse {
  readonly ok: true;
  readonly summary: ApiReferralMarketerSummary;
  readonly links: ApiReferralLinks;
}

export interface ApiReferralItem {
  readonly kind: "driver" | "customer";
  readonly displayName: string;
  readonly completedOrders: number;
  readonly requiredOrders: number;
  readonly qualified: boolean;
  readonly paidSubscriber: boolean;
  readonly attributedAt: string;
}

export interface ApiReferralReferralsResponse {
  readonly ok: true;
  readonly kind: "driver" | "customer";
  readonly items: readonly ApiReferralItem[];
}
