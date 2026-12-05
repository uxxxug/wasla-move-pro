/**
 * الغرض: `WR-51` (ADR 0313) — متى تُعرَضُ أسهمُ إرشادِ الراكب. **لمستخدمٍ جديدٍ وحدَه**: تختفي إلى
 *    الأبدِ (على هذا الحسابِ في تيليجرام) بعدَ أوّلِ طلبٍ يُرسَلُ أو حينَ يُخفيها الراكبُ بنفسِه، ولا
 *    تُرسَمُ قبلَ أن يُقرأَ التقدُّمُ (فلا تومضُ لمن رآها). ولا شريطَ عائمٌ يغطّي المحتوى أبداً.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider
 */

import { useCallback, useMemo } from "react";
import type { GuidePolicy } from "../../system/ui/GuideArrow.tsx";
import { type GuideProgress, hasSeenGuide, markGuideSeen } from "../../system/ui/guide-progress.ts";
import { useGuideProgress } from "../../system/ui/use-guide-progress.ts";

/** معرّفُ «رأى إرشادَ الطلب» في مخزنِ التقدُّم — رفعُ الرقمِ يُعيدُ الإرشادَ لمن رآه. */
export const RIDER_FLOW_GUIDE = "rider.flow.v2";

/** حكمٌ نقيٌّ: التقدُّمُ لم يُقرأ بعدُ ⇒ لا إرشاد؛ رآه ⇒ لا إرشاد؛ وإلّا يُعرَض. */
export function riderGuidesEnabled(progress: GuideProgress | null): boolean {
  return progress !== null && !hasSeenGuide(progress, RIDER_FLOW_GUIDE);
}

export function useRiderGuidePolicy(dismissLabel: string): {
  readonly policy: GuidePolicy;
  readonly finish: () => void;
} {
  const { progress, update } = useGuideProgress();
  const finish = useCallback(() => update((p) => markGuideSeen(p, RIDER_FLOW_GUIDE)), [update]);
  const enabled = riderGuidesEnabled(progress);
  const policy = useMemo<GuidePolicy>(
    () => ({ enabled, floating: false, onDismiss: finish, dismissLabel }),
    [enabled, finish, dismissLabel],
  );
  return { policy, finish };
}
