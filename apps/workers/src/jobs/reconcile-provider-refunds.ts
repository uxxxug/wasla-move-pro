/**
 * الغرض: مهمّةٌ دوريّةٌ تسألُ خادمَ مزوّدِ الدفعِ عن كلِّ محاولةِ استردادٍ بقيت
 *   `requested`/`pending` وتحسمُها — شبكةُ الأمانِ تحتَ ويبهوكِ الاسترداد (WR-84).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/workers/src/jobs
 * يستخدمه: apps/workers/src/container.ts (لكلِّ مدينةٍ مفعّلة، حين يكونُ المزوّدُ قادراً).
 *
 * لماذا؟ لأنّ مهلةً أو 5xx عندَ طلبِ الاسترداد لا تثبتُ أنّ المالَ لم يخرج، فتبقى
 * المحاولةُ `requested` بخطئها. هذه المهمّةُ تقرأُ الحقيقةَ من المزوّد (بالمعرّفِ أو
 * بمرجعِ التاجر)، ولا تعيدُ الطلبَ إلّا بالمفتاحِ نفسِه بعدَ أن تتأكّدَ أنّه لا استرداد.
 */

import {
  type ProviderRefundDeps,
  type ProviderRefundError,
  type ReconcileProviderRefundsOutcome,
  reconcileProviderRefunds,
} from "../../../../packages/application/financial/index.ts";
import type { Result } from "../../../../packages/shared/result/index.ts";

export interface ReconcileProviderRefundsJobInput {
  readonly cityId: string;
  readonly olderThanSeconds: number;
  readonly limit: number;
}

export async function runReconcileProviderRefunds(
  input: ReconcileProviderRefundsJobInput,
  deps: ProviderRefundDeps,
): Promise<Result<ReconcileProviderRefundsOutcome, ProviderRefundError>> {
  return reconcileProviderRefunds(
    { cityId: input.cityId, olderThanSeconds: input.olderThanSeconds, limit: input.limit },
    deps,
  );
}
