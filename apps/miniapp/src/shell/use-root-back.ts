/**
 * `WR-55` (ADR 0317) — خطّافُ رجوعِ الهاتفِ في الشاشاتِ الجذريّة. منفصلٌ عن
 * `ScreenFrame.tsx` لأنَّ الإطارَ لا يحملُ مؤقّتاً (حاجزُ «لا نصَّ مُضمَّنٌ ولا مؤقّتٌ
 * في شيفرةِ الهيكل»)؛ والقرارُ نفسُه نقيٌّ في `root-back.ts`، وهذا الملفُّ يربطُه
 * بحالةِ React ومؤقّتِ نافذةِ الضغطةِ الثانيةِ وحدَهما.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { closeApp } from "../tg/index.ts";
import { INITIAL_ROOT_BACK, ROOT_EXIT_WINDOW_MS, rootBackStep } from "./root-back.ts";

/**
 * `WR-55` (ADR 0317) — رجوعُ الهاتفِ في الشاشاتِ الجذريّة: غيرُ الرئيسيّةِ ⇒ الرئيسيّة،
 * والرئيسيّةُ ⇒ تنبيهٌ ثمَّ ضغطةٌ ثانيةٌ تُغلِقُ التطبيق (`root-back.ts`).
 */
export interface RootBackConfig {
  readonly atHome: boolean;
  readonly onHome: () => void;
  /** «اضغط رجوع مرةً أخرى للعودة إلى تيليجرام». */
  readonly exitHint: string;
  /** الإغلاقُ (يُستبدَلُ في الاختبار). الافتراضُ `closeApp` من طبقةِ `tg/`. */
  readonly onExit?: () => void;
}

/** يبني معالجَ الرجوعِ الجذريِّ ويُعيدُ معه هل التنبيهُ ظاهر. */
export function useRootBack(config: RootBackConfig | undefined): {
  readonly onBack: (() => void) | undefined;
  readonly hintVisible: boolean;
} {
  const state = useRef(INITIAL_ROOT_BACK);
  const latest = useRef(config);
  latest.current = config;
  const [hintVisible, setHintVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => clearTimer, [clearTimer]);
  // مغادرةُ الرئيسيّةِ تُسقِطُ الضغطةَ الأولى: العودةُ إليها تبدأُ من جديد.
  const atHome = config?.atHome === true;
  useEffect(() => {
    if (atHome) return;
    state.current = INITIAL_ROOT_BACK;
    clearTimer();
    setHintVisible(false);
  }, [atHome, clearTimer]);
  const onBack = useCallback(() => {
    const current = latest.current;
    if (current === undefined) return;
    const step = rootBackStep(state.current, { atHome: current.atHome, now: Date.now() });
    state.current = step.state;
    clearTimer();
    if (step.outcome === "home") {
      setHintVisible(false);
      current.onHome();
      return;
    }
    if (step.outcome === "exit") {
      setHintVisible(false);
      if (current.onExit !== undefined) current.onExit();
      else closeApp();
      return;
    }
    setHintVisible(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      state.current = INITIAL_ROOT_BACK;
      setHintVisible(false);
    }, ROOT_EXIT_WINDOW_MS);
  }, [clearTimer]);
  return { onBack: config === undefined ? undefined : onBack, hintVisible };
}
