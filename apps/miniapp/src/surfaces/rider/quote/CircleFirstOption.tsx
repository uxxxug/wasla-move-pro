/**
 * الغرض: WR-65 (ADR 0327) — خيارُ «اطلب من دائرتي أولًا» داخلَ نموذجِ الطلب (الشاشة 06).
 *   يُقرأُ العدُّ الحيُّ من الخادمِ عندَ الرسم؛ راكبٌ بلا دوائرَ أو عطلٌ ⇒ لا شيءَ يُرسَم. وعددٌ صفرٌ
 *   يُقالُ صراحةً ويُعطَّلُ الخيار — لا وعدَ بانتظارِ مَن لا يوجد. والمهلةُ من الخادمِ لا ثابتٌ هنا.
 * الحالة: منفّذ — 2026-11-30.
 * ينتمي إلى: apps/miniapp/src/surfaces/rider/quote
 */

import { useEffect, useState } from "react";
import "../../../../../../packages/shared/i18n/miniapp/ar-parts/rider-quote.ts";
import {
  type MiniAppLanguage,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/core.ts";
import type { CircleFirstAvailability, CircleFirstReader } from "./circle-first-api.ts";

export interface CircleFirstOptionProps {
  readonly language: MiniAppLanguage;
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
  readonly read: CircleFirstReader;
  /** للاختبارِ وحدَه: جوابٌ مقروءٌ سلفًا يُرسَمُ بلا شبكة. */
  readonly initial?: CircleFirstAvailability | null;
}

export function circleFirstHint(
  language: MiniAppLanguage,
  availability: CircleFirstAvailability,
): string {
  const t = miniAppTranslator(language);
  return availability.available === 0
    ? t("rider.quote.circleFirst.none")
    : t("rider.quote.circleFirst.available")
        .replace("{count}", String(availability.available))
        .replace("{seconds}", String(availability.windowSeconds));
}

export function CircleFirstOption({
  language,
  checked,
  onChange,
  read,
  initial,
}: CircleFirstOptionProps) {
  const t = miniAppTranslator(language);
  const [availability, setAvailability] = useState<CircleFirstAvailability | null>(initial ?? null);
  useEffect(() => {
    if (initial !== undefined) return;
    let live = true;
    void read("transport").then((value) => {
      if (live) setAvailability(value);
    });
    return () => {
      live = false;
    };
  }, [read, initial]);
  useEffect(() => {
    if (checked && (availability === null || availability.available === 0)) onChange(false);
  }, [availability, checked, onChange]);

  if (availability === null || availability.circles === 0) return null;
  const none = availability.available === 0;
  return (
    <fieldset className="qt__pickup">
      <label className="qt__pickup-option">
        <input
          type="checkbox"
          name="qt-circle-first"
          checked={checked && !none}
          disabled={none}
          onChange={(event) => onChange(event.target.checked)}
        />
        {t("rider.quote.circleFirst.title")}
      </label>
      <p className="qt__notes-hint" aria-live="polite">
        {circleFirstHint(language, availability)}
      </p>
    </fieldset>
  );
}
