/**
 * الغرض: ربطُ تقدّمِ الإرشادِ (`guide-progress.ts`) بـReact — البند `WR-46`.
 * الحالة: منفّذ فعلياً — البند `WR-46`.
 * ينتمي إلى: apps/miniapp/src/system/ui
 *
 * `progress` عدمٌ حتّى تُقرأَ القيمةُ المحفوظة — فلا تظهرُ جولةٌ رُئيَت قبلَ أن نعرفَ أنّها رُئيَت.
 */

import { useCallback, useEffect, useState } from "react";
import {
  type GuideProgress,
  type GuideProgressStore,
  guideProgressStore,
} from "./guide-progress.ts";

export interface GuideProgressHandle {
  readonly progress: GuideProgress | null;
  readonly update: (change: (current: GuideProgress) => GuideProgress) => void;
}

export function useGuideProgress(
  store: GuideProgressStore = guideProgressStore,
): GuideProgressHandle {
  const [progress, setProgress] = useState<GuideProgress | null>(null);
  useEffect(() => {
    let live = true;
    store.load().then((value) => {
      if (live) setProgress(value);
    });
    return () => {
      live = false;
    };
  }, [store]);
  const update = useCallback(
    (change: (current: GuideProgress) => GuideProgress) => {
      store.update(change).then(setProgress);
    },
    [store],
  );
  return { progress, update };
}
