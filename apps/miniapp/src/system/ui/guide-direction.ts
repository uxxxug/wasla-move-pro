/**
 * الغرض: اتّجاهُ سهمِ الإرشادِ من موضعِ الهدفِ الحقيقيِّ — البند `WR-46` (إصلاحُ سهمِ الراكب).
 *   كانَ الشريطُ العائمُ «الخطوة التالية» يُشيرُ إلى الأسفلِ دائماً ويقرأُ «مرئيٌّ» من
 *   `IntersectionObserver` على الشاشةِ كلِّها — فهدفٌ فوقَ الشاشةِ يُشارُ إليه بسهمٍ نازلٍ، وهدفٌ
 *   تحتَ شريطِ التبويبِ اللاصقِ يُحسَبُ ظاهراً، وفي آخرِ الصفحةِ يبقى السهمُ يُشيرُ إلى فراغ.
 * الحالة: منفّذ فعلياً — البند `WR-46`.
 * ينتمي إلى: apps/miniapp/src/system/ui
 * يُستخدم من: `GuideArrow` و`GuideTour`.
 *
 * قراراتٌ:
 *   ١) الحكمُ دالّةٌ نقيّةٌ على أرقامٍ (`classifyGuideTarget`) تُختبَرُ بلا متصفّح، والقياسُ من
 *      DOM في `measureGuideTarget` وحدَها.
 *   ٢) «المساحةُ المرئيّةُ» تقاطعُ نافذةِ العرضِ (`visualViewport`) معَ كلِّ حاوٍ مُمرَّرٍ يقصُّ
 *      الهدفَ، مطروحاً منها ما يلتصقُ بالحافّتينِ (شريطُ التبويب، `[data-guide-obstruct]`).
 *   ٣) لا سهمَ إلى فراغ: هدفٌ غائبٌ أو مخفيٌّ ⇒ `missing`؛ وهدفٌ في جهةٍ لا يمكنُ التمريرُ
 *      إليها (آخرُ الصفحة) ⇒ `end` — وكلاهما يُخفي الشريطَ العائم.
 */

export type GuideDirection = "visible" | "below" | "above" | "missing" | "end";

/** حدّا صندوقٍ على المحورِ الرأسيِّ بإحداثيّاتِ نافذةِ العرض. */
export interface GuideBox {
  readonly top: number;
  readonly bottom: number;
}

export interface GuideTargetInput {
  /** صندوقُ الهدف، أو `null` إن لم يكن في الصفحةِ أو كانَ مخفيّاً. */
  readonly target: GuideBox | null;
  /** المساحةُ المرئيّةُ فعلاً بعدَ القصِّ والحواجزِ اللاصقة. */
  readonly band: GuideBox;
  /** هل يمكنُ التمريرُ نحوَ الأسفلِ/الأعلى في أحدِ الحاوياتِ أو الصفحة؟ */
  readonly canScrollDown: boolean;
  readonly canScrollUp: boolean;
}

/** نسبةُ ما يجبُ أن يظهرَ من الهدفِ (أو من المساحةِ إن كانَ أطولَ منها) ليُعَدَّ ظاهراً. */
export const GUIDE_VISIBLE_RATIO = 0.5;

/** تقاطعُ صناديق — صندوقٌ فارغٌ (`bottom <= top`) إن لم تتقاطع. */
export function intersectBoxes(boxes: readonly GuideBox[]): GuideBox {
  let top = Number.NEGATIVE_INFINITY;
  let bottom = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    top = Math.max(top, box.top);
    bottom = Math.min(bottom, box.bottom);
  }
  return { top, bottom: Math.max(top, bottom) };
}

/**
 * الحكم: ظاهرٌ ⇒ يتوقّفُ الشريطُ ويبقى الإبراز؛ تحتَ ⇒ سهمٌ نازل؛ فوقَ ⇒ سهمٌ صاعد؛
 * غائبٌ أو في جهةٍ لا تمريرَ إليها ⇒ لا سهم.
 */
export function classifyGuideTarget(input: GuideTargetInput): GuideDirection {
  const { target, band } = input;
  if (target === null || target.bottom - target.top <= 0) return "missing";
  const bandHeight = band.bottom - band.top;
  const shown = Math.min(target.bottom, band.bottom) - Math.max(target.top, band.top);
  const needed =
    Math.min(target.bottom - target.top, Math.max(bandHeight, 0)) * GUIDE_VISIBLE_RATIO;
  if (bandHeight > 0 && shown > 0 && shown >= needed) return "visible";
  const targetCenter = (target.top + target.bottom) / 2;
  const bandCenter = (band.top + band.bottom) / 2;
  if (targetCenter >= bandCenter) return input.canScrollDown ? "below" : "end";
  return input.canScrollUp ? "above" : "end";
}

/** هل يُرسَمُ الشريطُ العائمُ لهذا الحكم؟ */
export function showsJump(direction: GuideDirection): direction is "below" | "above" {
  return direction === "below" || direction === "above";
}

// ─── القياسُ من DOM ───────────────────────────────────────────────────────────

const SCROLLABLE = /(auto|scroll|hidden|clip)/;
const OBSTRUCTIONS = ".app-frame__tabs, [data-guide-obstruct]";

function isHidden(element: Element): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return true;
  const style = getComputedStyle(element);
  return style.visibility === "hidden" || style.display === "none";
}

function scrollAncestors(element: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  let node = element.parentElement;
  while (node !== null && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if (SCROLLABLE.test(style.overflowY)) out.push(node);
    node = node.parentElement;
  }
  return out;
}

function viewportBox(): GuideBox {
  const vv = typeof window.visualViewport === "object" ? window.visualViewport : null;
  const height = vv?.height ?? window.innerHeight;
  return { top: 0, bottom: height };
}

/** الحواجزُ اللاصقةُ بالحافّتين تُقلِّصُ المساحة — شريطُ التبويبِ أوّلُها. */
function obstructedBand(base: GuideBox, ignore: Element | null): GuideBox {
  let { top, bottom } = base;
  const mid = (base.top + base.bottom) / 2;
  for (const element of Array.from(document.querySelectorAll(OBSTRUCTIONS))) {
    if (ignore !== null && (ignore.contains(element) || element.contains(ignore))) continue;
    if (isHidden(element)) continue;
    const position = getComputedStyle(element).position;
    if (position !== "sticky" && position !== "fixed") continue;
    const rect = element.getBoundingClientRect();
    if (rect.top >= mid) bottom = Math.min(bottom, rect.top);
    else if (rect.bottom <= mid) top = Math.max(top, rect.bottom);
  }
  return { top, bottom: Math.max(top, bottom) };
}

function canScroll(element: Element, down: boolean): boolean {
  const slack = 1;
  return down
    ? element.scrollTop + element.clientHeight < element.scrollHeight - slack
    : element.scrollTop > slack;
}

/** يقيسُ الهدفَ الحقيقيَّ الآن ويحكمُ عليه. */
export function measureGuideTarget(element: Element | null): GuideDirection {
  if (typeof window === "undefined" || element === null || isHidden(element)) return "missing";
  const rect = element.getBoundingClientRect();
  const ancestors = scrollAncestors(element);
  const clips = ancestors.map((a) => {
    const r = a.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });
  const band = obstructedBand(intersectBoxes([viewportBox(), ...clips]), element);
  const page = document.scrollingElement ?? document.documentElement;
  const scrollers: Element[] = [...ancestors, page];
  return classifyGuideTarget({
    target: { top: rect.top, bottom: rect.bottom },
    band,
    canScrollDown: scrollers.some((s) => canScroll(s, true)),
    canScrollUp: scrollers.some((s) => canScroll(s, false)),
  });
}

/**
 * يستدعي `onChange` كلّما تغيّرَ ما يُغيّرُ الموضع: تمريرٌ في أيِّ حاوٍ (`capture`)، تغيّرُ الحجمِ
 * أو الاتّجاه، `visualViewport` (لوحةُ المفاتيح)، وتغيّرُ أبعادِ الهدفِ أو الصفحة (هدفٌ يُحمَّلُ
 * متأخّراً). يُجمَّعُ في إطارِ رسمٍ واحدٍ فلا يُثقِلُ التطبيق.
 */
export function watchGuideLayout(target: Element, onChange: () => void): () => void {
  let frame = 0;
  const schedule = () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      onChange();
    });
  };
  const options: AddEventListenerOptions = { capture: true, passive: true };
  document.addEventListener("scroll", schedule, options);
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener("orientationchange", schedule, { passive: true });
  const vv = typeof window.visualViewport === "object" ? window.visualViewport : null;
  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
  resize?.observe(target);
  resize?.observe(document.body);
  const intersect =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(schedule, { threshold: [0, 0.25, 0.5, 0.75, 1] })
      : null;
  intersect?.observe(target);
  schedule();
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    document.removeEventListener("scroll", schedule, options);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("orientationchange", schedule);
    vv?.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
    resize?.disconnect();
    intersect?.disconnect();
  };
}

// ─── موضعُ فقاعةِ الجولة ─────────────────────────────────────────────────────

export interface GuideBubbleInput {
  readonly target: GuideBox;
  readonly bubbleHeight: number;
  readonly band: GuideBox;
  /** ما لا يُغطّى: أزرارُ القبولِ والرفضِ وتفاصيلُ العرض (`[data-tour-avoid]`). */
  readonly avoid: readonly GuideBox[];
  readonly gap?: number;
}

export interface GuideBubblePlacement {
  readonly side: "below" | "above";
  readonly top: number;
}

function overlap(a: GuideBox, b: GuideBox): number {
  return Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

/**
 * الفقاعةُ تحتَ الهدفِ أو فوقَه — أيُّهما يتّسعُ ولا يُغطّي ما يجبُ أن يبقى ظاهراً. إن ضاقَ
 * الجانبانِ اختيرَ الأقلُّ تغطيةً، وتبقى الفقاعةُ داخلَ المساحةِ المرئيّةِ دائماً.
 */
export function placeGuideBubble(input: GuideBubbleInput): GuideBubblePlacement {
  const gap = input.gap ?? 12;
  const { target, bubbleHeight: h, band } = input;
  const clamp = (top: number) => Math.min(Math.max(top, band.top + 4), band.bottom - h - 4);
  const candidates = [
    { side: "below" as const, top: target.bottom + gap },
    { side: "above" as const, top: target.top - gap - h },
  ].map((c) => {
    const fits = c.top >= band.top && c.top + h <= band.bottom;
    const top = clamp(c.top);
    const box = { top, bottom: top + h };
    const covered = input.avoid.reduce((sum, a) => sum + overlap(box, a), 0) + overlap(box, target);
    return { side: c.side, top, fits, covered };
  });
  const ranked = [...candidates].sort(
    (a, b) => Number(b.fits) - Number(a.fits) || a.covered - b.covered,
  );
  const best = ranked[0] ?? { side: "below" as const, top: clamp(target.bottom + gap) };
  return { side: best.side, top: best.top };
}
