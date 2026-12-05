/**
 * الغرض: برهانُ أنَّ حاجزَ ترتيبِ الهجراتِ يُسقِطُ ما يُتخطّى في الإنتاج. البند `WR-81`.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 * يُستخدم من: `bun test tests/unit` وخطوةُ `verify`.
 *
 * الحالةُ الأولى هيَ الخطرُ المقيسُ نفسُه: آخرُ مُطبَّقٍ في الإنتاجِ `20261212120000`
 * (WR-78)، وهجرةٌ تاليةٌ تُسمّى بتاريخِ يومِها الحقيقيّ `20261204…`.
 */

import { describe, expect, it } from "bun:test";
import { evaluateMigrationOrder } from "../../scripts/check-migration-order.ts";

const BASE = [
  "supabase/migrations/20261211120000_wr_76_circle_first_all_declined_handoff.sql",
  "supabase/migrations/20261212120000_wr_78_circle_release_respects_candidate.sql",
  "supabase/migrations/README.md",
];

describe("check-migration-order", () => {
  it("يُسقِطُ هجرةً بتاريخِ اليومِ الحقيقيِّ تقعُ قبلَ آخرِ مُطبَّق (الخطرُ المقيس)", () => {
    const r = evaluateMigrationOrder(BASE, [
      "supabase/migrations/20261204090000_wr_81_example.sql",
    ]);
    expect(r.baseMax).toBe("20261212120000");
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]?.detail).toContain("--from 20261212120000");
  });

  it("يُسقِطُ طابعًا مساويًا لأكبرِ قائم", () => {
    const r = evaluateMigrationOrder(BASE, ["supabase/migrations/20261212120000_wr_81_same.sql"]);
    expect(r.problems).toHaveLength(1);
  });

  it("يُسقِطُ طابعَين مكرَّرَين بين المضافات", () => {
    const r = evaluateMigrationOrder(BASE, [
      "supabase/migrations/20261213120000_wr_81_a.sql",
      "supabase/migrations/20261213120000_wr_81_b.sql",
    ]);
    expect(r.problems.map((p) => p.detail).some((d) => d.includes("مكرّر"))).toBe(true);
  });

  it("يُسقِطُ اسمًا بلا طابعٍ صالح", () => {
    const r = evaluateMigrationOrder(BASE, ["supabase/migrations/2026121312_short.sql"]);
    expect(r.problems).toHaveLength(1);
  });

  it("يقبلُ هجراتٍ بعدَ أكبرِ طابعٍ قائم، ويتجاهلُ غيرَ SQL", () => {
    const r = evaluateMigrationOrder(BASE, [
      "supabase/migrations/20261213120000_wr_81_a.sql",
      "supabase/migrations/20261213120100_wr_81_b.sql",
      "supabase/migrations/README.md",
    ]);
    expect(r.problems).toHaveLength(0);
  });

  it("لا مضافات ⇒ لا مشكلة", () => {
    expect(evaluateMigrationOrder(BASE, []).problems).toHaveLength(0);
  });
});
