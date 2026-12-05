/**
 * الغرض: آلةُ الحالةِ اليوميّةِ لرحلاتِ الدائرةِ المتكرّرة (`WR-66` · ADR 0328، المرحلة 1B) —
 *   نسخةٌ صرفةٌ بلا تبعيّاتٍ تُطابقُ `mobility_command` و`mobility_materialize_today` في
 *   `supabase/migrations/20261203120000_wr_66_mobility_routines.sql`، ويحرسُ التطابقَ اختبارُ
 *   `tests/unit/wr-66-routine-day.test.ts` (نصُّ الهجرة) و`tests/integration/wr-66-mobility-routines.test.ts`.
 * الحالة: منفّذ فعلياً — `WR-66`.
 * ينتمي إلى: domain/mobility
 * يُستخدم من: `packages/application/network/mobility-routine.ts` وواجهةِ «شبكتي».
 *
 * القاعدةُ مرجعُ الحقيقة (`Server-Authoritative`)؛ هذه النسخةُ تعرضُ ما يجوزُ من أزرارٍ ولا تحكمُ.
 */

export const ROUTINE_DAY_STATES = [
  "SCHEDULED",
  "CHECKIN_OPEN",
  "DRIVER_CONFIRMED",
  "HANDED_OFF_TO_MOVE",
  "COMPLETED",
  "SKIPPED",
  "CANCELLED_WITH_REASON",
] as const;
export type RoutineDayState = (typeof ROUTINE_DAY_STATES)[number];

export const TERMINAL_DAY_STATES: readonly RoutineDayState[] = [
  "COMPLETED",
  "SKIPPED",
  "CANCELLED_WITH_REASON",
];

/** يُفتَحُ تأكيدُ الصباحِ قبلَ النافذةِ بهذه الدقائق — `interval '180 minutes'` في القاعدة. */
export const CHECKIN_LEAD_MINUTES = 180;
/** هامشُ رؤيةِ المشاهدِ قبلَ النافذةِ وبعدَها — `interval '30 minutes'` في القاعدة. */
export const VIEWER_MARGIN_MINUTES = 30;

export const MOBILITY_LIMITS = Object.freeze({
  dependentsPerGuardian: 10,
  routinesPerOwner: 10,
  passengersPerRoutine: 6,
  viewersPerRoutine: 5,
  dependentNameMax: 40,
  labelMax: 60,
  placeLabelMax: 80,
  reasonMax: 140,
  windowMinutesMin: 10,
  windowMinutesMax: 120,
  windowMinutesDefault: 30,
});

export type RoutineDayEvent =
  | { readonly kind: "OPEN_CHECKIN" }
  | { readonly kind: "EXPIRE" }
  | { readonly kind: "CHECKIN"; readonly present: boolean }
  | { readonly kind: "DRIVER_CONFIRM" }
  | { readonly kind: "DRIVER_APOLOGIZE" }
  | { readonly kind: "COMPLETE" }
  | { readonly kind: "CANCEL" };

export interface RoutineDaySnapshot {
  readonly state: RoutineDayState;
  /** تأكيدُ المالكِ صباحًا: `null` ما لم يؤكّد. */
  readonly present: boolean | null;
}

/** الحالةُ التاليةُ أو `null` إن كانَ الانتقالُ ممنوعًا — بالقواعدِ نفسِها في `mobility_command`. */
export function nextRoutineDay(
  day: RoutineDaySnapshot,
  event: RoutineDayEvent,
): RoutineDaySnapshot | null {
  const { state } = day;
  switch (event.kind) {
    case "OPEN_CHECKIN":
      return state === "SCHEDULED" ? { state: "CHECKIN_OPEN", present: day.present } : null;
    case "EXPIRE":
      return state === "SCHEDULED" || state === "CHECKIN_OPEN"
        ? { state: "SKIPPED", present: day.present }
        : null;
    case "CHECKIN":
      if (state !== "CHECKIN_OPEN") return null;
      return event.present
        ? { state: "CHECKIN_OPEN", present: true }
        : { state: "SKIPPED", present: false };
    case "DRIVER_CONFIRM":
      return state === "CHECKIN_OPEN" && day.present === true
        ? { state: "DRIVER_CONFIRMED", present: true }
        : null;
    case "DRIVER_APOLOGIZE":
      return state === "CHECKIN_OPEN" || state === "DRIVER_CONFIRMED"
        ? { state: "HANDED_OFF_TO_MOVE", present: day.present }
        : null;
    case "COMPLETE":
      return state === "DRIVER_CONFIRMED" || state === "HANDED_OFF_TO_MOVE"
        ? { state: "COMPLETED", present: day.present }
        : null;
    case "CANCEL":
      return TERMINAL_DAY_STATES.includes(state)
        ? null
        : { state: "CANCELLED_WITH_REASON", present: day.present };
  }
}

/** بِتُّ يومِ الأسبوع: الأحدُ `0` ← `1` … السبتُ `6` ← `64` (`extract(dow …)` في القاعدة). */
export function weekdayBit(dayOfWeek: number): number {
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return 0;
  return 1 << dayOfWeek;
}

export function isWeekdayMask(mask: unknown): mask is number {
  return typeof mask === "number" && Number.isInteger(mask) && mask >= 1 && mask <= 127;
}

/** `HH:MM` إلى دقائقِ اليوم، أو `null`. */
export function minutesOfDay(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (match === null) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export interface RoutineWindow {
  readonly weekdays: number;
  readonly startMinute: number;
  readonly windowMinutes: number;
}

/** تداخلُ نافذتينِ لسائقٍ واحد — `mobility_driver_overlaps` حرفًا: يومٌ مشتركٌ وتقاطعٌ بالدقائق. */
export function routineWindowsOverlap(a: RoutineWindow, b: RoutineWindow): boolean {
  if ((a.weekdays & b.weekdays) === 0) return false;
  return (
    a.startMinute < b.startMinute + b.windowMinutes &&
    b.startMinute < a.startMinute + a.windowMinutes
  );
}
