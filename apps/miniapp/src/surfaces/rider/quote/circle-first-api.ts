/**
 * الغرض: WR-65 (ADR 0327) — العدُّ الحيُّ لسائقي دوائرِ الراكبِ في الشاشة 06. نداءٌ واحدٌ ومحلّلٌ
 *   صارم: شكلٌ غيرُ متوقَّعٍ أو عطلٌ ⇒ `null` فيُخفى الخيارُ، ولا يُعرَضُ رقمٌ لم يقلْه الخادم.
 * الحالة: منفّذ — 2026-11-30.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/quote
 */

import { apiFetch } from "../../../api/client.ts";

export interface CircleFirstAvailability {
  readonly circles: number;
  readonly available: number;
  readonly windowSeconds: number;
}

export type CircleFirstReader = (service: "transport") => Promise<CircleFirstAvailability | null>;

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

export function parseCircleFirstAvailability(raw: unknown): CircleFirstAvailability | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const circles = count(r.circles);
  const available = count(r.available);
  const windowSeconds = count(r.windowSeconds);
  if (r.ok !== true || circles === null || available === null || windowSeconds === null) {
    return null;
  }
  return { circles, available, windowSeconds };
}

export const readCircleFirstViaApi: CircleFirstReader = async (service) => {
  try {
    return parseCircleFirstAvailability(
      await apiFetch<unknown>(`/v1/network/circle-first?service=${service}`),
    );
  } catch {
    return null;
  }
};
