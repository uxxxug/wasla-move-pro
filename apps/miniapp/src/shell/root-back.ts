/**
 * الغرض: `WR-55` (ADR 0317) — زرُّ الرجوعِ في الشاشاتِ الجذريّة لا يُخرِجُ من التطبيق.
 * الحالة: منفّذ فعلياً — 2026-11-20.
 * ينتمي إلى: apps/miniapp/src/shell
 * يُستخدم من: `ScreenFrame.tsx` (الوضعُ `root`).
 *
 * ## المشكلة (بلاغُ المالك 2026-11-20)
 *
 * في الشاشاتِ الجذريّةِ (الرئيسية، رحلاتي، الدعم، حسابي — وعندَ السائقِ العروضُ ومهمّتي…)
 * كانَ زرُّ تيليجرامَ مخفيّاً، فرجوعُ الهاتفِ (Android) يُغلِقُ التطبيقَ ويعيدُ المستخدمَ إلى
 * البوت فيضطرُّ إلى فتحِه من جديد.
 *
 * ## القرار
 *
 *   - تبويبٌ جذريٌّ غيرُ الرئيسيِّ ⇒ الرجوعُ يعيدُ إلى الرئيسيّة.
 *   - الرئيسيّةُ ⇒ الضغطةُ الأولى تُظهِرُ «اضغط رجوع مرةً أخرى للعودة إلى تيليجرام»، والثانيةُ
 *     خلالَ `ROOT_EXIT_WINDOW_MS` تُغلِقُ التطبيق. بعدَ المهلةِ تعودُ الضغطةُ «أولى».
 *   - وخيارٌ صريحٌ «العودة إلى تيليجرام» في الحسابِ يُغلِقُ مباشرةً.
 *
 * والمنطقُ ههنا نقيٌّ (لا React ولا تيليجرام) كي يُختبَرَ بساعةٍ مزيّفة.
 */

/** مهلةُ الضغطةِ الثانية — تكفي لنقرةٍ مقصودةٍ ولا تُبقي التنبيهَ طويلاً. */
export const ROOT_EXIT_WINDOW_MS = 2_500;

export type RootBackOutcome = "home" | "hint" | "exit";

export interface RootBackState {
  /** وقتُ الضغطةِ الأولى في الرئيسيّة، أو `null`. */
  readonly armedAt: number | null;
}

export const INITIAL_ROOT_BACK: RootBackState = Object.freeze({ armedAt: null });

/** قرارُ ضغطةِ الرجوعِ في شاشةٍ جذريّة. */
export function rootBackStep(
  state: RootBackState,
  input: { readonly atHome: boolean; readonly now: number },
): { readonly state: RootBackState; readonly outcome: RootBackOutcome } {
  if (!input.atHome) return { state: INITIAL_ROOT_BACK, outcome: "home" };
  if (state.armedAt !== null && input.now - state.armedAt <= ROOT_EXIT_WINDOW_MS) {
    return { state: INITIAL_ROOT_BACK, outcome: "exit" };
  }
  return { state: { armedAt: input.now }, outcome: "hint" };
}
