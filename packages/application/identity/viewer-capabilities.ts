/**
 * الغرض: `WR-71` (ADR 0333) — **الموضعُ الواحدُ على الخادمِ** لاشتقاقِ السطحِ النشِطِ والقدراتِ
 *   المنتَجيّةِ من بياناتٍ موثوقة (`users.role` و`is_blocked` وصفوفِ `riders`/`drivers` المقروءةِ
 *   بمحوّلِ القراءة)، ونسخةِ عقدِ القدراتِ التي يتحقّقُ منها جسرُ التطبيقِ المصغَّر.
 * الحالة: منفّذ فعلياً — البند `WR-71` (المرحلة 6A). نُقلَ إليه ما كانَ في `resolve-viewer.ts`
 *   منذُ `WR-60` **بلا تغييرٍ في الاشتقاق**، وأُضيفَت نسخةُ العقد.
 * ينتمي إلى: application/identity
 * يُستخدم من: `resolve-viewer.ts` (ومنه `GET /v1/me` وتضمينُ جلسةِ تيليجرام بـ`mePayloadFrom`).
 * ملاحظات مستقبلية: `merchant`/`service_provider` مؤجَّلتانِ إلى المرحلة 4 — لا تُضافانِ إلى
 *   `GRANTABLE_CAPABILITIES` إلّا ببندٍ وADR يرفعانِ `CAPABILITY_CONTRACT`.
 *
 * ## حدودُ المسؤوليّة
 *
 * **داخلَ النطاق:** أيُّ سطحٍ يُفتَحُ للتطبيقِ المصغَّرِ، وأيُّ قدراتٍ **للعرضِ** تُعلَن له.
 * **خارجَ النطاق:** التفويضُ على العمليّات. كلُّ مسارٍ في البوابةِ يُفوِّضُ بنفسِه (الدورُ من
 * القاعدةِ، ملكيّةُ الكائنِ، الحجبُ، حالةُ التوثيق)، ولا يقرأُ هذه القدراتِ ولا يثقُ بها.
 * ولا يقرأُ اسمَ البوتِ ولا مدخلًا من العميل: مدخلُه حسابٌ مقروءٌ من القاعدةِ وحدَه.
 */

import type { ViewerIdentity, ViewerRole, ViewerStatus } from "./ports.ts";

/** `unknown` غيابُ صفٍّ لا دور (انظر `resolve-viewer.ts`). */
export type CapabilityRole = ViewerRole | "unknown";

/**
 * نسخةُ عقدِ «السطح والقدرات» في `GET /v1/me` (`capability_contract`). الجسرُ في العميلِ
 * يرفضُ أيَّ نسخةٍ لا يعرفُها رفضًا مغلقًا — لا يُخمِّنُ معنى قدرةٍ لم يُبنَ لها.
 */
export const CAPABILITY_CONTRACT = 1 as const;

/** السطوحُ التي يُوجَّهُ إليها اليوم (الخيار A: بلا تبويبِ «اكسب»). */
export type ViewerActiveSurface = "rider" | "driver" | "admin";

/** القدراتُ الممنوحةُ في النسخة 1 — راكبٌ وسائقٌ موثَّقٌ فقط. */
export type ViewerCapability = "rider" | "driver";

export const GRANTABLE_CAPABILITIES: readonly ViewerCapability[] = ["rider", "driver"];

/**
 * مؤجَّلتانِ إلى المرحلة 4: مُسمّاتانِ هنا كي يُختبَرَ غيابُهما، **لا تُمنحانِ أبدًا** في النسخة 1.
 */
export const DEFERRED_CAPABILITIES = ["merchant", "service_provider"] as const;

/** السطحُ النشِط — من الدورِ والحالةِ وحدَهما، لا من البوت (ADR 0322 §١). */
export function activeSurfaceFor(
  role: CapabilityRole,
  status: ViewerStatus,
): ViewerActiveSurface | null {
  if (status !== "active") return null;
  if (role === "rider" || role === "driver" || role === "admin") return role;
  return null;
}

/**
 * القدراتُ — **من صفوفٍ موثوقةٍ لا من الدورِ ولا من البوت** (قرارُ ADR 0322 كما هو):
 *   ــ `rider`: للحسابِ صفٌّ في `riders`.
 *   ــ `driver`: للحسابِ صفٌّ في `drivers` و**`verification_status = 'verified'`** — يحسمُها استعلامُ
 *      محوّلِ القراءةِ (`VIEWER_ACCOUNT_SQL`) لا الواجهة. سائقٌ غيرُ موثَّقٍ يفتحُ سطحَه لإكمالِ وثائقِه
 *      **بلا قدرةِ `driver`**، والعروضُ تحجبُها البوابةُ عنه بشرطِ التوثيقِ نفسِه.
 * هويّةٌ واحدةٌ قد تحملُ القدرتَين (`WSL-…` واحد)؛ والسطحُ مع ذلك واحدٌ من الدور. الترتيبُ ثابت،
 * ولا قدرةَ لمن لا هويّةَ له (غيرُ المسجَّلِ أو صفٌّ قبلَ الإسناد).
 */
export function capabilitiesFor(identity: ViewerIdentity | undefined): readonly ViewerCapability[] {
  if (identity === undefined) return [];
  const out: ViewerCapability[] = [];
  if (identity.hasRiderProfile) out.push("rider");
  if (identity.hasVerifiedDriverProfile) out.push("driver");
  return out;
}
