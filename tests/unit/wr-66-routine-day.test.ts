/**
 * الغرض: آلةُ الحالةِ اليوميّةِ (`WR-66` · ADR 0328) — النسخةُ الصرفةُ وتطابقُها مع نصِّ الهجرة:
 *   الحالاتُ السبعُ نفسُها في قيدِ `mobility_routine_days.state`، والمهلتانِ (180 و30 دقيقة)
 *   نفساهما في `mobility_materialize_today` و`mobility_overview`، والانتقالاتُ المسموحةُ وحدَها.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CHECKIN_LEAD_MINUTES,
  nextRoutineDay,
  ROUTINE_DAY_STATES,
  type RoutineDayEvent,
  type RoutineDayState,
  routineWindowsOverlap,
  VIEWER_MARGIN_MINUTES,
  weekdayBit,
} from "../../packages/domain/mobility/routine-day.ts";

const SQL = readFileSync(
  new URL("../../supabase/migrations/20261203120000_wr_66_mobility_routines.sql", import.meta.url),
  "utf8",
);

const EVENTS: RoutineDayEvent[] = [
  { kind: "OPEN_CHECKIN" },
  { kind: "EXPIRE" },
  { kind: "CHECKIN", present: true },
  { kind: "CHECKIN", present: false },
  { kind: "DRIVER_CONFIRM" },
  { kind: "DRIVER_APOLOGIZE" },
  { kind: "COMPLETE" },
  { kind: "CANCEL" },
];

describe("آلةُ الحالةِ اليوميّة — تطابقُ الهجرة", () => {
  it("الحالاتُ السبعُ هي قيدُ الجدولِ حرفًا وبالترتيب", () => {
    const block = /state\s+text not null default 'SCHEDULED' check \(state in \(([^)]*)\)\)/.exec(
      SQL,
    );
    expect(block).not.toBeNull();
    const states = [...(block?.[1] ?? "").matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(states).toEqual([...ROUTINE_DAY_STATES]);
  });

  it("مهلةُ فتحِ التأكيدِ (180) وهامشُ المشاهدِ (30) نفساهما في القاعدة", () => {
    expect(SQL).toContain(`interval '${CHECKIN_LEAD_MINUTES} minutes'`);
    expect(SQL).toContain(`d.window_start - interval '${VIEWER_MARGIN_MINUTES} minutes'`);
    expect(SQL).toContain(`d.window_end + interval '${VIEWER_MARGIN_MINUTES} minutes'`);
  });
});

describe("آلةُ الحالةِ اليوميّة — الانتقالات", () => {
  const allowed = (state: RoutineDayState, present: boolean | null) =>
    EVENTS.map((e) => nextRoutineDay({ state, present }, e)?.state ?? null);

  it("الحالاتُ النهائيّةُ لا تتحرّك", () => {
    for (const state of ["COMPLETED", "SKIPPED", "CANCELLED_WITH_REASON"] as const) {
      expect(allowed(state, true).every((s) => s === null)).toBe(true);
    }
  });

  it("السائقُ لا يؤكّدُ قبلَ تأكيدِ الحضور، والغيابُ يُنهي اليوم", () => {
    expect(
      nextRoutineDay({ state: "CHECKIN_OPEN", present: null }, { kind: "DRIVER_CONFIRM" }),
    ).toBeNull();
    expect(
      nextRoutineDay({ state: "CHECKIN_OPEN", present: null }, { kind: "CHECKIN", present: false }),
    ).toEqual({ state: "SKIPPED", present: false });
    expect(
      nextRoutineDay({ state: "CHECKIN_OPEN", present: true }, { kind: "DRIVER_CONFIRM" }),
    ).toEqual({ state: "DRIVER_CONFIRMED", present: true });
  });

  it("الاعتذارُ يُسلِّمُ إلى Move من التأكيدِ أو قبلَه، لا من الجدولةِ ولا بعدَ الإكمال", () => {
    expect(allowed("SCHEDULED", null)[5]).toBeNull();
    expect(allowed("CHECKIN_OPEN", true)[5]).toBe("HANDED_OFF_TO_MOVE");
    expect(allowed("DRIVER_CONFIRMED", true)[5]).toBe("HANDED_OFF_TO_MOVE");
    expect(allowed("HANDED_OFF_TO_MOVE", true)[6]).toBe("COMPLETED");
  });

  it("الجدولةُ تُفتَحُ أو تنقضي ولا تقبلُ تأكيدًا", () => {
    expect(allowed("SCHEDULED", null)).toEqual([
      "CHECKIN_OPEN",
      "SKIPPED",
      null,
      null,
      null,
      null,
      null,
      "CANCELLED_WITH_REASON",
    ]);
  });
});

describe("منعُ تداخلِ نافذتينِ للسائق", () => {
  it("يومٌ مشتركٌ وتقاطعٌ بالدقائق ⇒ تداخل؛ والتماسُّ عندَ الحدِّ ليسَ تداخلًا", () => {
    const a = { weekdays: weekdayBit(0) | weekdayBit(1), startMinute: 405, windowMinutes: 30 };
    expect(
      routineWindowsOverlap(a, { weekdays: weekdayBit(1), startMinute: 420, windowMinutes: 30 }),
    ).toBe(true);
    expect(
      routineWindowsOverlap(a, { weekdays: weekdayBit(2), startMinute: 420, windowMinutes: 30 }),
    ).toBe(false);
    expect(
      routineWindowsOverlap(a, { weekdays: weekdayBit(0), startMinute: 435, windowMinutes: 30 }),
    ).toBe(false);
    expect(weekdayBit(6)).toBe(64);
    expect(weekdayBit(7)).toBe(0);
  });
});
