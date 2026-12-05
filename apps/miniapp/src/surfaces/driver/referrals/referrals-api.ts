/**
 * الغرض: نداءا لوحةِ المسوّقِ — **قراءتانِ لا كتابةَ فيهما**.
 * الحالة: منفَّذٌ فعليّاً.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/referrals
 * يُستخدم من: `ReferralsScreen.tsx`
 * الحاكم: docs/adr/0094-project-independence.md
 *
 * ## لِمَ **تُعادُ المحاولةُ** ههنا
 *
 * لأنَّ هاتَينِ قراءتانِ لا كاتبَتانِ: إعادةُ قراءةٍ بعدَ انقطاعِ شبكةٍ لا تُعيدُ
 * فعلاً نجحَ ولم يصلْ جوابُه. ولكنَّ الإعادةَ **بزرٍّ يفهمُه الإنسانُ** لا حلقةً
 * تلقائيّةً.
 *
 * ## وما لا تفعلُه هذه النداءاتُ عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا تُرسِلُ معرِّفَ سائقٍ**: الهويّةُ في الرمزِ الموقَّعِ وحدَه.
 *   ــ **لا تُخزِّنُ جواباً محلّيّاً**: لوحٌ مخزَّنٌ يُقرأُ حالاً لا حالاً.
 *   ــ **لا تجمعُ النداءَينِ في واحدٍ**: القائمةُ تُطلَبُ عندَ فتحِ التبويبِ فحسب.
 */

import { apiFetch } from "../../../api/client.ts";
import type {
  ApiReferralPanelResponse,
  ApiReferralReferralsResponse,
} from "./referrals-contract.ts";

export type * from "./referrals-contract.ts";

export function readReferralPanel(): Promise<ApiReferralPanelResponse> {
  return apiFetch<ApiReferralPanelResponse>("/v1/referral/panel", { method: "GET" });
}

export function readReferralReferrals(
  kind: "driver" | "customer",
  limit: number,
): Promise<ApiReferralReferralsResponse> {
  return apiFetch<ApiReferralReferralsResponse>(
    `/v1/referral/panel/referrals?kind=${kind}&limit=${String(limit)}`,
    { method: "GET" },
  );
}
