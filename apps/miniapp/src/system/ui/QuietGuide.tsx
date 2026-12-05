/**
 * الغرض: `WR-54` (ADR 0316) — طبقةُ «السهمِ الذكيِّ الهادئ» للتطبيقِ كلِّه (راكبٌ وسائق · رحلةٌ
 *   وتوصيل). تراقبُ السكونَ: إن توقّفَ المستخدمُ عندَ خطوةٍ أو تركَ رسالةً أو تقييماً ينتظر، أشارت
 *   إليه بحلقةٍ خفيفةٍ وسهمٍ صغيرٍ وسطرٍ قصير. وإن كانَ الهدفُ خارجَ الشاشةِ ظهرَ «سهمٌ خفيٌّ»
 *   شفّافٌ عندَ الحافّةِ يأخذُه إليه بلمسة. أيُّ لمسةٍ أو تمريرٍ يُخفيها فوراً.
 * الحالة: منفّذ فعلياً — `WR-54`.
 * ينتمي إلى: apps/miniapp/src/system/ui · يُركَّبُ في `Shell` مرّةً واحدة.
 *
 * ما لا تفعلُه: لا تضغطُ شيئاً عن المستخدم، ولا تحجبُ اللمس (`pointer-events: none` إلّا السهمَ
 *   الخفيّ)، ولا تظهرُ فوقَ نافذةٍ حواريّةٍ مفتوحة، ولا تحفظُ شيئاً على الجهاز.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  type NudgeCandidate,
  type NudgePlacement,
  parseNudge,
  pickNudge,
  placeNudge,
  SHOW_FOR_MS,
} from "./quiet-guide.ts";

/** عدّادُ الظهورِ لكلِّ معرّفٍ طوالَ الفتحة — في الذاكرةِ وحدَها. */
const SHOWN_COUNTS = new Map<string, number>();

/** نوافذُ تحجبُ الصفحةَ: لا إشارةَ فوقَها. */
const BLOCKING = '[aria-modal="true"], .ocam';
/** أقصى عرضٍ لسطرِ الإشارة — يُقصُّ إلى عرضِ الشاشةِ ناقصاً الحوافّ. */
const CUE_MAX_WIDTH = 280;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

interface Shown {
  readonly candidate: NudgeCandidate;
  readonly element: HTMLElement;
  readonly placement: NudgePlacement;
  readonly rect: { top: number; left: number; width: number; height: number };
  readonly at: number;
}

function usable(element: HTMLElement): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return false;
  if ((element as HTMLButtonElement).disabled === true) return false;
  if (element.getAttribute("aria-disabled") === "true") return false;
  return element.closest("[inert], [hidden], [aria-hidden='true']") === null;
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function snapshot(element: HTMLElement) {
  const r = element.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

/** هل يُرى مركزُ الهدفِ فعلاً، لا يغطّيه شيء؟ */
function uncovered(element: HTMLElement): boolean {
  const r = element.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
  const y = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 1);
  const hit = document.elementFromPoint?.(x, y);
  return hit === null || hit === undefined || element === hit || element.contains(hit);
}

export interface QuietGuideProps {
  readonly tickMs?: number;
}

export function QuietGuide({ tickMs = 1000 }: QuietGuideProps) {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  const lastActivity = useRef(Date.now());
  const firstSeen = useRef(new Map<string, number>());

  const show = useCallback((next: Shown | null) => {
    shownRef.current = next;
    setShown(next);
  }, []);

  useEffect(() => {
    const onActivity = () => {
      lastActivity.current = Date.now();
      if (shownRef.current !== null) show(null);
    };
    for (const name of ACTIVITY_EVENTS)
      window.addEventListener(name, onActivity, { capture: true, passive: true });
    // التمريرُ نشاطٌ أيضاً (ولو في حاوٍ داخليّ) — يُخفي الإشارةَ كي لا تنفصلَ عن هدفِها.
    document.addEventListener("scroll", onActivity, { capture: true, passive: true });

    const tick = () => {
      const now = Date.now();
      if (document.visibilityState === "hidden") return;
      if (document.querySelector(BLOCKING) !== null) {
        if (shownRef.current !== null) show(null);
        return;
      }
      const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-nudge]")).filter(
        usable,
      );
      const byId = new Map<string, HTMLElement>();
      const candidates: NudgeCandidate[] = [];
      elements.forEach((element, order) => {
        const c = parseNudge(
          {
            id: element.getAttribute("data-nudge"),
            label: element.getAttribute("data-nudge-label"),
            kind: element.getAttribute("data-nudge-kind"),
            delay: element.getAttribute("data-nudge-delay"),
            priority: element.getAttribute("data-nudge-priority"),
          },
          order,
        );
        if (c === null || byId.has(c.id)) return;
        byId.set(c.id, element);
        candidates.push(c);
      });
      const seen = firstSeen.current;
      for (const id of Array.from(seen.keys())) if (!byId.has(id)) seen.delete(id);
      for (const id of byId.keys()) if (!seen.has(id)) seen.set(id, now);

      const current = shownRef.current;
      if (current !== null) {
        const alive = byId.get(current.candidate.id) === current.element;
        if (!alive || now - current.at > SHOW_FOR_MS) show(null);
        return;
      }

      const pick = pickNudge({
        candidates,
        now,
        lastActivity: lastActivity.current,
        firstSeen: seen,
        shows: SHOWN_COUNTS,
        stepGuideActive: document.querySelector(".guide--on") !== null,
      });
      if (pick === null) return;
      const element = byId.get(pick.id);
      if (element === undefined) return;
      const rect = snapshot(element);
      const placement = placeNudge(
        { top: rect.top, bottom: rect.top + rect.height },
        window.innerHeight,
      );
      const onScreen = placement === "above" || placement === "below";
      if (onScreen && !uncovered(element)) return;
      SHOWN_COUNTS.set(pick.id, (SHOWN_COUNTS.get(pick.id) ?? 0) + 1);
      show({ candidate: pick, element, placement, rect, at: now });
    };
    // مؤقّتٌ متسلسلٌ لا `setInterval` (F1-07): كلُّ نبضةٍ تُجدوِلُ التاليةَ بعدَ أن تنتهي.
    let timer: ReturnType<typeof setTimeout>;
    const beat = () => {
      tick();
      timer = setTimeout(beat, tickMs);
    };
    timer = setTimeout(beat, tickMs);
    return () => {
      clearTimeout(timer);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, true);
      document.removeEventListener("scroll", onActivity, true);
    };
  }, [tickMs, show]);

  if (shown === null) return null;
  const { candidate, placement, rect, element } = shown;

  if (placement === "offscreen-up" || placement === "offscreen-down") {
    const up = placement === "offscreen-up";
    return (
      <button
        type="button"
        className={`qg-edge ${up ? "qg-edge--up" : "qg-edge--down"}`}
        aria-label={candidate.label}
        onClick={() => {
          element.scrollIntoView({
            block: "center",
            behavior: reducedMotion() ? "auto" : "smooth",
          });
          // بعدَ الوصولِ تظهرُ الحلقةُ على الهدفِ نفسِه دونَ أن تُحسَبَ ظهوراً جديداً.
          window.setTimeout(
            () => {
              if (!usable(element)) return;
              const r = snapshot(element);
              show({
                candidate,
                element,
                placement: placeNudge({ top: r.top, bottom: r.top + r.height }, window.innerHeight),
                rect: r,
                at: Date.now(),
              });
            },
            reducedMotion() ? 50 : 450,
          );
        }}
      >
        <span className="qg-edge__arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
            <path
              d={up ? "M12 5l-7 7h4.5v7h5v-7H19z" : "M12 19l7-7h-4.5V5h-5v7H5z"}
              fill="currentColor"
            />
          </svg>
        </span>
        <span className="qg-edge__label">{candidate.label}</span>
      </button>
    );
  }

  const pad = 4;
  const above = placement === "above";
  const centerX = rect.left + rect.width / 2;
  const width = window.innerWidth;
  const cueWidth = Math.min(CUE_MAX_WIDTH, width - 32);
  const cueX = Math.min(Math.max(centerX, cueWidth / 2 + 16), width - cueWidth / 2 - 16);
  const edgeY = above ? rect.top - pad : rect.top + rect.height + pad;
  return (
    <div className="qg">
      <div
        className="qg__ring"
        style={{
          top: `${String(rect.top - pad)}px`,
          left: `${String(rect.left - pad)}px`,
          width: `${String(rect.width + pad * 2)}px`,
          height: `${String(rect.height + pad * 2)}px`,
        }}
      />
      <span
        className={`qg__arrow ${above ? "qg__arrow--down" : "qg__arrow--up"}`}
        style={{ top: `${String(edgeY)}px`, left: `${String(centerX)}px` }}
        aria-hidden="true"
      />
      <p
        className={`qg__cue ${above ? "qg__cue--above" : "qg__cue--below"}`}
        style={{
          top: `${String(edgeY)}px`,
          left: `${String(cueX)}px`,
          maxWidth: `${String(cueWidth)}px`,
        }}
        role="status"
      >
        {candidate.label}
      </p>
    </div>
  );
}
