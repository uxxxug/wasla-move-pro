/**
 * الغرض: نموذجُ عرضِ لوحةِ المسوّقِ — دالّاتٌ نقيّةٌ تُحوِّلُ الردَّ إلى مفاتيحِ
 *   نصٍّ وأرقامٍ معروضةٍ، **بلا JSX وبلا شبكةٍ وبلا ساعةٍ**.
 * الحالة: منفَّذٌ فعليّاً.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/referrals
 * يُستخدم من: `ReferralsScreen.tsx`، ويُقاسُ مباشرةً في `tests/unit`.
 * الحاكم: docs/adr/0094-project-independence.md
 *
 * ## وما لا يفعلهُ هذا الملفُّ عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا يُخترِعُ رابطاً**: الروابطُ من الجوابِ وحدَه.
 *   ــ **لا يُخفي حقلاً غابَ**: «غيرُ معروفٍ» يُقالُ صراحةً لا يُمسَحُ.
 */

import type {
  ApiReferralItem,
  ApiReferralPanelResponse,
  ApiReferralReferralsResponse,
} from "./referrals-contract.ts";

/** رموزُ العطبِ التي لهذه الشاشةِ نصٌّ لها — مُقابِلةٌ لقائمةِ الطبقةِ حرفاً. */
const KNOWN_ERRORS: ReadonlySet<string> = new Set([
  "SESSION_REQUIRED",
  "SESSION_REJECTED",
  "PANEL_NOT_AVAILABLE",
  "NOT_A_MARKETER",
]);

export function referralErrorKey(code: string): string {
  return KNOWN_ERRORS.has(code)
    ? `driver.referrals.error.${code}`
    : "driver.referrals.error.UNKNOWN";
}

/** أيُّ الأعطابِ **تُعادُ المحاولةُ فيه بزرٍّ** — تعطُّلُ اللوحِ يُعادُ، ورفضُ
 * الهويّةِ لا: إعادةُ النداءِ تردُّ الرفضَ عينَه. */
export function isRetryableReferralError(code: string): boolean {
  return code === "PANEL_NOT_AVAILABLE" || code === "UNKNOWN";
}

export interface ReferralPanelModel {
  readonly code: string;
  readonly isDriverPartner: boolean;
  readonly uniqueVisitors: number;
  readonly registrations: number;
  readonly qualifiedDrivers: number;
  readonly qualifiedCustomers: number;
  readonly ledgerPending: number;
  readonly ledgerApproved: number;
  readonly ledgerPaid: number;
  readonly links: readonly {
    readonly key: "unified" | "customerDirect" | "driverDirect";
    readonly url: string;
  }[];
}

export function toReferralPanel(response: ApiReferralPanelResponse): ReferralPanelModel {
  const s = response.summary;
  return {
    code: s.code,
    isDriverPartner: s.marketerKind === "driver",
    uniqueVisitors: s.visits.uniqueVisitors,
    registrations: s.registrations,
    qualifiedDrivers: s.drivers.qualified,
    qualifiedCustomers: s.customers.qualified,
    ledgerPending: s.ledger.pending,
    ledgerApproved: s.ledger.approved,
    ledgerPaid: s.ledger.paid,
    links: [
      { key: "unified", url: response.links.unified },
      { key: "customerDirect", url: response.links.customerDirect },
      { key: "driverDirect", url: response.links.driverDirect },
      // رابطُ الميني‌آبِ للعملاءِ (?startapp=) حُذفَ بأمرِ المالكِ 2026-11-10: يفتحُ
      // بوتَ العميلِ نفسَه الذي يفتحُه customerDirect (?start=)، فكان مكرَّرًا.
      // الحقلُ باقٍ في عقدِ الـAPI (links.miniappCustomer) ولا يُعرَض.
    ],
  };
}

export interface ReferralItemModel {
  readonly displayName: string;
  /** للمفتاحِ فقط: الرمزُ قد يتكرّرُ، والاسمُ قد يتكرّرُ، والاثنانِ معَ الوقتِ لا. */
  readonly attributedAt: string;
  readonly completedOrders: number;
  readonly requiredOrders: number;
  readonly qualified: boolean;
}

export function toReferralItems(
  response: ApiReferralReferralsResponse,
): readonly ReferralItemModel[] {
  return response.items.map((item: ApiReferralItem) => ({
    displayName: item.displayName,
    attributedAt: item.attributedAt,
    completedOrders: item.completedOrders,
    requiredOrders: item.requiredOrders,
    qualified: item.qualified,
  }));
}
