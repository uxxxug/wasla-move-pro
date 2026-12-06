/**
 * الغرض: **موضعُ نداءِ ربطِ الهويّةِ بـCORE** (`P-1.7` · `ADR-W09` · O-8 في wasla-core).
 *   يُودِعُ `move.identity.linked` في صندوقِ الصادرِ **داخلَ معاملةِ التسجيلِ نفسِها**
 *   التي تُثبِّتُ هويّةَ MOVE (صفُّ `users`) ورمزَ وصلةَ (مُشغِّلُ `after insert on users`
 *   يُصدِرُ `wasla_identities` في المعاملةِ ذاتِها): فلا هويّةَ مُثبَّتةٌ بلا طلبِ ربطٍ،
 *   ولا طلبَ ربطٍ لهويّةٍ لم تُثبَّتْ.
 *
 * الحالة: منفّذ فعلياً — 2026-12-06. **مُعطَّلٌ افتراضياً**: لا يُنادى إلّا حينَ يُفعِّلُه
 *   المُشغِّلُ (`CORE_IDENTITY_LINK_ENABLED=true`) على قاعدةٍ طُبِّقَت عليها هجراتُ
 *   `deferred/core-integration` — فقاعدةُ المنتجِ اليومَ لا تحملُ الصادرَ (O-7، ADR-W04)،
 *   ومسارُ التسجيلِ فيها لا يتغيّرُ حرفاً.
 *
 * لماذا هنا لا في مُشغِّلِ قاعدةٍ ولا في جلسةِ الدخول:
 *   - التسجيلُ يقعُ **بعدَ إثباتِ القناة**: معرّفُ تيليجرامَ يصلُ من تحديثٍ موقَّعٍ من
 *     تيليجرامَ أو من `initData` مُتحقَّقٍ منها في جلسةِ التطبيقِ المصغَّر؛ ولا تسجيلَ بلاه.
 *   - **لا ربطَ لمجرّدِ إصدارِ رمزٍ أو فتحِ جلسة**: المُشغِّلُ على `wasla_identities` كانَ
 *     سيربطُ كلَّ رمزٍ يُصدَرُ أيّاً كانَ سببُه، وجلسةُ الدخولِ لا تُثبِّتُ هويّةً.
 *   - الإعادةُ آمنة: مفتاحُ منعِ التكرارِ `move.identity.linked:<user_id>` فريدٌ في الصادر،
 *     فتسجيلٌ ثانٍ (تحديثُ ملفٍّ، سباقُ نقرتَين) لا يُودِعُ طلباً ثانياً.
 *
 * ينتمي إلى: infrastructure/identity · يُستخدم من: `directories.ts` (`riders.register`,
 *   `drivers.register`).
 */

import { randomUUID } from "node:crypto";
import type { Sql } from "../db/client.ts";
import { currentRequestId } from "../observability/correlation.ts";

/** خيارُ الربط — يُمرَّرُ من التركيبِ، ولا يُقرأُ من البيئةِ هنا. */
export interface CoreIdentityLinkOptions {
  /** `true` فقط على قاعدةٍ فيها هجراتُ التكاملِ المؤجَّلة (`link_wasla_identity_to_core`). */
  readonly coreIdentityLink: boolean;
}

export const CORE_IDENTITY_LINK_DISABLED: CoreIdentityLinkOptions = { coreIdentityLink: false };

interface LinkResult {
  readonly ok: boolean;
  readonly enqueued?: boolean;
  readonly error?: string;
  readonly dedup_key?: string;
}

/**
 * يُودِعُ طلبَ الربطِ في المعاملةِ المُمرَّرة. رفضُ الدالّةِ (`ok:false`) **يرمي**، فتُلغى
 * المعاملةُ كلُّها: هويّةٌ تُثبَّتُ بلا طلبِ ربطِها هيَ بالضبطِ ما يمنعُه شرطُ الذرّيّة —
 * والرفضُ لا يقعُ إلّا لرمزٍ غيرِ قانونيٍّ أو معرّفٍ فارغٍ، وكلاهما عطبٌ لا حالةُ مستخدم.
 */
export async function linkIdentityToCoreInTransaction(
  tx: Sql,
  userId: string,
  telegramUserId: string,
): Promise<LinkResult> {
  const correlationId = currentRequestId() ?? randomUUID();
  const rows = await tx<{ result: LinkResult }[]>`
    select link_wasla_identity_to_core(
      ${userId}::uuid, 'telegram', ${telegramUserId}, ${correlationId}
    ) as result`;
  const result = rows[0]?.result;
  if (result === undefined || result.ok !== true) {
    throw new Error(`link_wasla_identity_to_core رفضَ: ${result?.error ?? "بلا نتيجة"}`);
  }
  return result;
}
