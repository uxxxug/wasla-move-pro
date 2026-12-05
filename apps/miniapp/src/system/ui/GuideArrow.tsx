/**
 * الغرض: سهمُ «الخطوةِ التالية» — البند `WR-44`. بعدَ أن يُنجِزَ الراكبُ خطوةً يظهرُ سهمٌ
 *   متحرّكٌ فوقَ الزرِّ أو الحقلِ المطلوبِ التالي معَ سطرٍ يقولُ ماذا يفعل، وحلقةٌ نابضةٌ حولَه.
 *   ويبقى ظاهراً حتّى يصلَ إليه الراكبُ ويضغطَه (أي حتّى تتغيّرَ الخطوةُ). وإن كانَ الهدفُ
 *   خارجَ الشاشةِ ظهرَ شريطٌ عائمٌ أسفلَها «الخطوة التالية: …» يأخذُه إليه بلمسةٍ.
 * الحالة: منفّذ فعلياً — البند `WR-44`.
 * ينتمي إلى: apps/miniapp/src/system/ui
 * يُستخدم من: `HomeScreen` و`DestinationScreen` و`QuoteScreen` (`RequestForm`) و`MapPinPicker`.
 *
 * قراراتٌ:
 *   ٠) `WR-46`: الشريطُ العائمُ يتبعُ موضعَ الهدفِ الحقيقيَّ (`guide-direction.ts`): تحتَ ⇒ سهمٌ
 *      نازل، فوقَ ⇒ صاعد، ظاهرٌ ⇒ يختفي ويبقى الإبراز، غائبٌ أو آخرُ الصفحة ⇒ لا سهم. ويُعادُ
 *      الحسابُ عندَ كلِّ تمريرٍ (ولو في حاوٍ داخليٍّ) وتغيّرِ حجمٍ أو اتّجاهٍ أو هدفٍ متأخّر.
 *   ١) الغلافُ يُرسَمُ **دائماً** ويتغيّرُ صنفُه وحدَه: لو أُضيفَ الغلافُ وأُزيلَ لَأُعيدَ تركيبُ
 *      الحقلِ المُغلَّفِ وضاعَ تركيزُ الكتابةِ فيه.
 *   ٢) التمريرُ إلى الهدفِ عندَ **ظهورِ** السهمِ وحدَه (`scrollOnShow`)، لا عندَ كلِّ رسمٍ —
 *      ولا يُمرَّرُ إلى حقلٍ يكتبُ فيه الراكبُ أصلاً.
 *   ٣) `prefers-reduced-motion`: السهمُ ثابتٌ بلا قفزٍ والتمريرُ فوريٌّ (القاعدةُ في `global.css`).
 *   ٤) لا نصَّ ثابتاً ههنا: السطرُ يأتي مُترجَماً من الشاشةِ (القسم 9.11).
 */

import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import {
  type GuideDirection,
  measureGuideTarget,
  showsJump,
  watchGuideLayout,
} from "./guide-direction.ts";

/**
 * `WR-51` (ADR 0313) — سياسةُ الإرشادِ لسطحٍ كامل: هل تُعرَضُ الأسهمُ أصلاً (لمستخدمٍ جديدٍ وحدَه)،
 * وهل يُرسَمُ شريطُ «الخطوة التالية» العائمُ الذي يغطّي المحتوى، وزرُّ إخفائها. بلا مزوِّدٍ تبقى
 * السياسةُ القديمةُ كما هي (التسجيلُ يحكمُها بنفسِه).
 */
export interface GuidePolicy {
  readonly enabled: boolean;
  readonly floating: boolean;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
}

const DEFAULT_GUIDE_POLICY: GuidePolicy = { enabled: true, floating: true };

export const GuidePolicyContext = createContext<GuidePolicy>(DEFAULT_GUIDE_POLICY);

export interface GuideArrowProps {
  /** هل هذا الهدفُ هوَ الخطوةُ التاليةُ الآن؟ */
  readonly active: boolean;
  /** ما يُقالُ للراكبِ فوقَ السهمِ — مُترجَمٌ سلفاً. */
  readonly label: string;
  /** نصُّ الشريطِ العائمِ حينَ يكونُ الهدفُ خارجَ الشاشةِ — مُترجَمٌ سلفاً. */
  readonly jumpLabel?: string;
  /** يُمرَّرُ الهدفُ إلى وسطِ الشاشةِ حينَ يصيرُ خطوةً تاليةً. */
  readonly scrollOnShow?: boolean;
  readonly children: ReactNode;
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function scrollToTarget(element: Element | null): void {
  if (element === null || typeof element.scrollIntoView !== "function") return;
  element.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
}

/** الهدفُ الحقيقيُّ داخلَ الغلاف: أوّلُ عنصرٍ ليسَ السطرَ ولا الشريط. */
function targetOf(wrapper: HTMLElement | null): Element | null {
  if (wrapper === null) return null;
  for (const child of Array.from(wrapper.children)) {
    if (!child.classList.contains("guide__cue") && !child.classList.contains("guide__jump")) {
      return child;
    }
  }
  return null;
}

/** مسارا السهم: نازلٌ إلى هدفٍ تحتَ الشاشة، وصاعدٌ إلى هدفٍ فوقَها. */
const JUMP_PATHS = [
  { direction: "below", path: "M12 4v14M6 12l6 6 6-6", modifier: "guide__jump--down" },
  { direction: "above", path: "M12 20V6M6 12l6-6 6 6", modifier: "guide__jump--up" },
] as const;

export function GuideArrow({
  active: requested,
  label,
  jumpLabel,
  scrollOnShow = true,
  children,
}: GuideArrowProps) {
  const policy = useContext(GuidePolicyContext);
  // الإرشادُ معطَّلٌ للسطح ⇒ السهمُ صامتٌ كأنّه غيرُ نشط: الهدفُ يُرسَمُ كما هو بلا لافتةٍ ولا شريط.
  const active = requested && policy.enabled;
  const wrapper = useRef<HTMLDivElement | null>(null);
  const [direction, setDirection] = useState<GuideDirection>("visible");
  const wasActive = useRef(false);

  useEffect(() => {
    if (active && !wasActive.current && scrollOnShow) scrollToTarget(targetOf(wrapper.current));
    wasActive.current = active;
  }, [active, scrollOnShow]);

  useEffect(() => {
    if (!active) {
      setDirection("visible");
      return;
    }
    const element = wrapper.current;
    if (element === null || typeof window === "undefined") return;
    return watchGuideLayout(element, () => {
      setDirection(measureGuideTarget(targetOf(element)));
    });
  }, [active]);

  const jump = JUMP_PATHS.find((x) => x.direction === direction);
  const missing = active && direction === "missing";
  return (
    <div
      ref={wrapper}
      className={`guide${active && !missing ? " guide--on" : ""}${policy.floating ? "" : " guide--quiet"}`}
      data-guide={active}
      data-guide-direction={active ? direction : undefined}
    >
      {active && !missing ? (
        <p className="guide__cue" role="status">
          <span className="guide__label">{label}</span>
          {policy.onDismiss === undefined ? null : (
            <button
              type="button"
              className="guide__dismiss"
              aria-label={policy.dismissLabel}
              onClick={policy.onDismiss}
            >
              ×
            </button>
          )}
          <svg
            className="guide__arrow"
            viewBox="0 0 24 24"
            width="28"
            height="28"
            aria-hidden="true"
            focusable="false"
          >
            <path
              d="M12 3v15M5 12l7 7 7-7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </p>
      ) : null}
      {children}
      {active && policy.floating && showsJump(direction) && jump !== undefined ? (
        <button
          type="button"
          className={`guide__jump ${jump.modifier}`}
          data-guide-jump={direction}
          onClick={() => scrollToTarget(targetOf(wrapper.current))}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
            <path
              d={jump.path}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{jumpLabel ?? label}</span>
        </button>
      ) : null}
    </div>
  );
}
