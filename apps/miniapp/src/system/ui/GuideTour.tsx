/**
 * الغرض: جولةُ إرشادٍ قصيرةٌ مرتبطةٌ بعناصرَ حقيقيّةٍ في الشاشة — البند `WR-46`.
 *   كلُّ خطوةٍ تُشيرُ إلى عنصرٍ يحملُ `data-tour="…"`: حلقةٌ حولَه وفقاعةٌ بسطرٍ قصيرٍ وزرّا
 *   «التالي» و«تخطٍّ». لا إحداثيّاتٍ ثابتة: الموضعُ يُقاسُ من `getBoundingClientRect` ويُعادُ
 *   عندَ كلِّ تمريرٍ وتغيّرِ حجمٍ (`guide-direction.ts`).
 * الحالة: منفّذ فعلياً — البند `WR-46`.
 * ينتمي إلى: apps/miniapp/src/system/ui
 * يُستخدم من: جولةِ «اربح معنا» وإرشادِ أوّلِ عرضٍ وتذكيرِ «متوفر».
 *
 * قراراتٌ:
 *   ١) لا تعتيمَ ولا حاجزَ لمس: الطبقةُ `pointer-events: none` إلّا الفقاعة — فلا تمنعُ الجولةُ
 *      قبولَ طلبٍ ولا رفضَه ولا أيَّ زرٍّ آخر.
 *   ٢) لا سهمَ إلى فراغ: خطوةٌ هدفُها غائبٌ (لم يُحمَّل بعدَ مهلةٍ قصيرةٍ أو أُخفيَ) تُتخطّى، وإن
 *      لم يبقَ شيءٌ أُغلقت الجولة. سهمٌ واحدٌ في كلِّ لحظة.
 *   ٣) الفقاعةُ لا تُغطّي ما يحملُ `data-tour-avoid` (تفاصيلُ العرضِ وزرّا القبولِ والرفض).
 *   ٤) الهدفُ خارجَ الشاشة ⇒ الفقاعةُ مثبّتةٌ في الحافّةِ القريبةِ بسهمٍ نحوَه، ولمسُها يمرّرُ إليه.
 *   ٥) النصوصُ تأتي مُترجَمةً من الشاشة (القسم 9.11)، والاتجاهُ من `dir` الصفحة.
 */

import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  type GuideBox,
  type GuideDirection,
  measureGuideTarget,
  placeGuideBubble,
  watchGuideLayout,
} from "./guide-direction.ts";

export interface GuideTourStep {
  /** قيمةُ `data-tour` للعنصرِ الحقيقيِّ الذي تُشيرُ إليه الخطوة. */
  readonly target: string;
  readonly text: string;
}

export interface GuideTourLabels {
  readonly next: string;
  readonly done: string;
  readonly skip: string;
  /** «{n} من {total}» */
  readonly progress: string;
}

export interface GuideTourProps {
  readonly open: boolean;
  readonly steps: readonly GuideTourStep[];
  readonly labels: GuideTourLabels;
  /** `completed=true` إن بلغَ آخرَ خطوة، و`false` إن تخطّى أو لم يبقَ هدف. */
  readonly onClose: (completed: boolean) => void;
  /** مهلةُ انتظارِ هدفٍ يُحمَّلُ متأخّراً قبلَ تخطّي خطوتِه. */
  readonly waitMs?: number;
}

/** صنفُ الطبقةِ حسبَ موضعِ الهدف — جدولٌ حرفيٌّ يقرؤه حاجزُ تغطيةِ الأصناف. */
const DOCKS = [
  { direction: "below", modifier: "gtour--dock-bottom" },
  { direction: "above", modifier: "gtour--dock-top" },
] as const;

const SIDES = [
  { side: "below", modifier: "gtour__bubble--below" },
  { side: "above", modifier: "gtour__bubble--above" },
] as const;

/** لا مُعدِّل: فقاعةٌ مرسوّةٌ بلا سهم، أو هدفٌ ظاهرٌ بلا رسوّ. */
const NO_MODIFIER = { modifier: "" } as const;

function findTarget(id: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(id)}"]`);
}

function avoidBoxes(target: Element): GuideBox[] {
  return Array.from(document.querySelectorAll("[data-tour-avoid]"))
    .filter((el) => !el.contains(target) && !target.contains(el))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0)
    .map((r) => ({ top: r.top, bottom: r.bottom }));
}

function band(): GuideBox {
  const height = window.visualViewport?.height ?? window.innerHeight;
  return { top: 0, bottom: height };
}

interface Layout {
  readonly direction: GuideDirection;
  readonly ring: { top: number; left: number; width: number; height: number } | null;
  readonly bubbleTop: number | null;
  readonly side: "below" | "above";
  readonly arrowX: number;
}

export function GuideTour({ open, steps, labels, onClose, waitMs = 1500 }: GuideTourProps) {
  const [index, setIndex] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const bubble = useRef<HTMLDivElement | null>(null);
  const measuredHeight = useRef(120);
  const closed = useRef(false);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (open) {
      closed.current = false;
      setIndex(0);
    }
  }, [open]);

  const close = useCallback(
    (completed: boolean) => {
      if (closed.current) return;
      closed.current = true;
      setLayout(null);
      onClose(completed);
    },
    [onClose],
  );

  const step = open ? steps[index] : undefined;

  const advance = useCallback(() => {
    if (index + 1 >= steps.length) close(true);
    else setIndex(index + 1);
  }, [index, steps.length, close]);

  // الهدفُ: يُنتظَرُ قليلاً إن تأخّرَ تحميلُه، ثمّ تُتخطّى خطوتُه — لا سهمَ إلى فراغ.
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTarget(null);
    if (!mounted || step === undefined) return;
    const found = findTarget(step.target);
    if (found !== null) {
      setTarget(found);
      return;
    }
    const observer = new MutationObserver(() => {
      const late = findTarget(step.target);
      if (late !== null) {
        observer.disconnect();
        clearTimeout(timer);
        setTarget(late);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    const timer = setTimeout(() => {
      observer.disconnect();
      if (index + 1 >= steps.length) close(false);
      else setIndex(index + 1);
    }, waitMs);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [mounted, step, index, steps.length, close, waitMs]);

  // أوّلَ ظهورِ الخطوةِ يُمرَّرُ الهدفُ إلى الوسط.
  useEffect(() => {
    if (target === null || typeof target.scrollIntoView !== "function") return;
    if (measureGuideTarget(target) !== "visible") {
      target.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [target]);

  const measure = useCallback(() => {
    if (target === null) return;
    const direction = measureGuideTarget(target);
    if (direction === "missing") {
      // اختفى الهدفُ أثناءَ الخطوة (أُغلِقَ عرضٌ مثلاً) ⇒ إلى التالية.
      advance();
      return;
    }
    const rect = target.getBoundingClientRect();
    const height = bubble.current?.getBoundingClientRect().height || measuredHeight.current;
    measuredHeight.current = height;
    const view = band();
    const placement = placeGuideBubble({
      target: { top: rect.top, bottom: rect.bottom },
      bubbleHeight: height,
      band: view,
      avoid: avoidBoxes(target),
    });
    const box = bubble.current?.getBoundingClientRect();
    const left = box?.left ?? 12;
    const width = box?.width ?? window.innerWidth - 24;
    const rtl =
      bubble.current !== null && window.getComputedStyle(bubble.current).direction === "rtl";
    const fromInlineStart = (x: number) => (rtl ? width - x : x);
    setLayout({
      direction,
      ring:
        direction === "visible"
          ? {
              top: rect.top - 4,
              left: rect.left - 4,
              width: rect.width + 8,
              height: rect.height + 8,
            }
          : null,
      bubbleTop: direction === "visible" ? placement.top : null,
      side: placement.side,
      // المسافةُ من بدايةِ السطر (يمينُ RTL · يسارُ LTR) فتعملُ `inset-inline-start` في الاتّجاهين.
      arrowX: Math.min(
        Math.max(fromInlineStart(rect.left + rect.width / 2 - left), 20),
        width - 20,
      ),
    });
  }, [target, advance]);

  useLayoutEffect(() => {
    if (target === null) return;
    return watchGuideLayout(target, measure);
  }, [target, measure]);

  // أوّلُ رسمٍ يفترضُ ارتفاعاً للفقاعة؛ إن خالفَه الحقيقيُّ أُعيدَ الموضعُ مرّةً (يتقارب).
  useLayoutEffect(() => {
    const real = bubble.current?.getBoundingClientRect().height ?? 0;
    if (layout !== null && real > 0 && Math.abs(real - measuredHeight.current) > 1) measure();
  }, [layout, measure]);

  if (!open || !mounted || step === undefined || target === null || layout === null) return null;

  const last = index + 1 >= steps.length;
  const dock = DOCKS.find((d) => d.direction === layout.direction) ?? NO_MODIFIER;
  const side =
    (layout.ring !== null ? SIDES.find((s) => s.side === layout.side) : undefined) ?? NO_MODIFIER;
  const bubbleStyle: CSSProperties =
    layout.bubbleTop === null ? {} : { top: `${Math.round(layout.bubbleTop)}px` };
  const arrowStyle = { "--gtour-arrow-x": `${Math.round(layout.arrowX)}px` } as CSSProperties;
  const progress = labels.progress
    .replace("{n}", String(index + 1))
    .replace("{total}", String(steps.length));

  return createPortal(
    <div
      className={`gtour ${dock.modifier}`.trimEnd()}
      data-tour-step={step.target}
      data-tour-direction={layout.direction}
    >
      {layout.ring !== null ? (
        <div
          className="gtour__ring"
          aria-hidden="true"
          style={{
            top: `${layout.ring.top}px`,
            left: `${layout.ring.left}px`,
            width: `${layout.ring.width}px`,
            height: `${layout.ring.height}px`,
          }}
        />
      ) : null}
      <div
        ref={bubble}
        className={`gtour__bubble ${side.modifier}`.trimEnd()}
        role="dialog"
        aria-live="polite"
        style={{ ...bubbleStyle, ...arrowStyle }}
      >
        {layout.ring === null ? (
          <button
            type="button"
            className="gtour__jump"
            onClick={() => target.scrollIntoView({ block: "center", behavior: "smooth" })}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path
                d={layout.direction === "above" ? "M12 20V6M6 12l6-6 6 6" : "M12 4v14M6 12l6 6 6-6"}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : null}
        <p className="gtour__text">{step.text}</p>
        <div className="gtour__actions">
          <span className="gtour__progress">{steps.length > 1 ? progress : ""}</span>
          <button type="button" className="gtour__skip" onClick={() => close(false)}>
            {labels.skip}
          </button>
          <button type="button" className="gtour__next" onClick={advance}>
            {last ? labels.done : labels.next}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
