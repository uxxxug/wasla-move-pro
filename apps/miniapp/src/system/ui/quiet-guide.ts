/**
 * الغرض: `WR-54` (ADR 0316) — «السهمُ الذكيُّ الهادئ»: قرارُ مَن يُشارُ إليه ومتى، دالّةً نقيّةً
 *   تُختبَرُ بلا متصفّح. السطوحُ لا تستدعي شيئاً: تَسِمُ العنصرَ بـ`data-nudge` فحسب، والطبقةُ
 *   (`QuietGuide.tsx`) تقيسُ وتسألُ هذه الدوالَّ ثمّ ترسم.
 * الحالة: منفّذ فعلياً — `WR-54`.
 * ينتمي إلى: apps/miniapp/src/system/ui
 *
 * العقدُ على العنصر:
 *   `data-nudge="<معرّفٌ ثابت>"`          — مفتاحُ العدِّ (ثلاثُ مرّاتٍ في الفتحةِ الواحدةِ على الأكثر).
 *   `data-nudge-label="<نصٌّ مُترجَم>"`    — ما يُقالُ للمستخدم. بلا نصٍّ لا إشارة.
 *   `data-nudge-kind="step|attention"`    — `step` خطوةٌ تالية (تنتظرُ أطول، وتَصمُتُ إن كانَ سهمُ
 *                                          `WR-44` ظاهراً)؛ `attention` شيءٌ ينتظرُه (رسالة · تقييم).
 *   `data-nudge-delay="<ms>"`             — سكونٌ قبلَ الإشارة (اختياريّ).
 *   `data-nudge-priority="<عدد>"`         — للتفاضلِ بينَ عنصرَين (اختياريّ؛ الأكبرُ أوّلاً).
 *
 * قراراتٌ:
 *   ١) **السكونُ لا الوقتُ وحدَه**: العدُّ من آخرِ لمسةٍ/مفتاح/تمريرٍ أو من ظهورِ العنصرِ أيّهما
 *      أحدث — فالمستخدمُ المشغولُ لا يُقاطَع، والمتوقِّفُ يُدَلُّ بهدوء.
 *   ٢) **يتباعدُ ولا يُلحّ**: كلُّ ظهورٍ يُضاعِفُ الانتظارَ التالي، وبعدَ ثلاثٍ يسكتُ إلى الفتحةِ
 *      التالية. لا شيءَ يُحفظُ على الجهاز (سياسةُ التخزين): الذاكرةُ تكفي.
 *   ٣) الانتباهُ قبلَ الخطوة، ثمّ الأولويّةُ، ثمّ ترتيبُ الصفحة.
 */

export type NudgeKind = "step" | "attention";

export const DEFAULT_DELAY_MS: Readonly<Record<NudgeKind, number>> = {
  attention: 6_000,
  step: 15_000,
};
export const MIN_DELAY_MS = 2_000;
export const MAX_SHOWS_PER_ID = 3;
/** مدّةُ بقاءِ الإشارةِ إن لم يلمسِ المستخدمُ شيئاً — ثمّ تذوبُ وتعودُ لاحقاً (أو لا تعود). */
export const SHOW_FOR_MS = 9_000;

export interface NudgeCandidate {
  readonly id: string;
  readonly label: string;
  readonly kind: NudgeKind;
  readonly delayMs: number;
  readonly priority: number;
  /** ترتيبُه في الصفحة. */
  readonly order: number;
}

export interface NudgeAttrs {
  readonly id: string | null;
  readonly label: string | null;
  readonly kind: string | null;
  readonly delay: string | null;
  readonly priority: string | null;
}

/** يقرأُ سماتِ عنصرٍ — `null` إن نقصَ المعرّفُ أو النصّ. */
export function parseNudge(attrs: NudgeAttrs, order: number): NudgeCandidate | null {
  const id = attrs.id?.trim() ?? "";
  const label = attrs.label?.trim() ?? "";
  if (id === "" || label === "") return null;
  const kind: NudgeKind = attrs.kind === "step" ? "step" : "attention";
  const rawDelay = Number(attrs.delay);
  const delayMs =
    attrs.delay !== null && Number.isFinite(rawDelay)
      ? Math.max(MIN_DELAY_MS, rawDelay)
      : DEFAULT_DELAY_MS[kind];
  const rawPriority = Number(attrs.priority);
  const priority = attrs.priority !== null && Number.isFinite(rawPriority) ? rawPriority : 0;
  return { id, label, kind, delayMs, priority, order };
}

/** الانتظارُ قبلَ الظهورِ رقمِ `shows + 1`: يتضاعفُ معَ كلِّ ظهورٍ سابق. */
export function delayFor(candidate: NudgeCandidate, shows: number): number {
  return candidate.delayMs * 2 ** Math.max(0, shows);
}

export interface PickInput {
  readonly candidates: readonly NudgeCandidate[];
  readonly now: number;
  /** آخرُ تفاعلٍ للمستخدم. */
  readonly lastActivity: number;
  /** متى رُئِيَ كلُّ معرّفٍ أوّلَ مرّةٍ في هذه الشاشة. */
  readonly firstSeen: ReadonlyMap<string, number>;
  readonly shows: ReadonlyMap<string, number>;
  /** سهمُ الخطوةِ الأصليُّ (`WR-44`) ظاهرٌ ⇒ لا خطوةَ ثانيةٌ تنافسُه. */
  readonly stepGuideActive: boolean;
}

function rank(a: NudgeCandidate, b: NudgeCandidate): number {
  if (a.kind !== b.kind) return a.kind === "attention" ? -1 : 1;
  if (a.priority !== b.priority) return b.priority - a.priority;
  return a.order - b.order;
}

/** مَن يُشارُ إليه الآن — أو `null`. */
export function pickNudge(input: PickInput): NudgeCandidate | null {
  const ready = input.candidates.filter((c) => {
    if (c.kind === "step" && input.stepGuideActive) return false;
    const shows = input.shows.get(c.id) ?? 0;
    if (shows >= MAX_SHOWS_PER_ID) return false;
    const since = Math.max(input.lastActivity, input.firstSeen.get(c.id) ?? input.now);
    return input.now - since >= delayFor(c, shows);
  });
  ready.sort(rank);
  return ready[0] ?? null;
}

export type NudgePlacement = "above" | "below" | "offscreen-up" | "offscreen-down";

/** أينَ تُرسَمُ الإشارة: فوقَ الهدفِ أو تحتَه إن كانَ ظاهراً، وإلّا سهمٌ خفيٌّ عندَ الحافّة. */
export function placeNudge(
  rect: { readonly top: number; readonly bottom: number },
  viewportHeight: number,
  bubbleHeight = 56,
): NudgePlacement {
  const center = (rect.top + rect.bottom) / 2;
  if (rect.bottom <= 0 || center < 0) return "offscreen-up";
  if (rect.top >= viewportHeight || center > viewportHeight) return "offscreen-down";
  return rect.top >= bubbleHeight + 16 ? "above" : "below";
}
