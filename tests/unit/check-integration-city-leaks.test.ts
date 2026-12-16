/**
 * الغرض: سوالبُ حارسِ «مدينةُ اختبارٍ متروكة» بلا قاعدةِ بيانات.
 * الحالة: منفَّذ — 2026-12-16.
 */
import { describe, expect, it } from "bun:test";
import { describeLeaks, leakedCities } from "../../scripts/lib/integration-city-leaks.ts";

const SEED = ["JED", "MED", "MKK", "RUH", "TIF"];

describe("leakedCities", () => {
  it("لا تسرُّبَ حين تتطابقُ القائمتان", () => {
    expect(leakedCities(SEED, [...SEED].reverse())).toEqual([]);
    expect(describeLeaks([])).toBe("");
  });

  it("يكشفُ المدنَ المتروكةَ التي سبّبَت تقطُّعَ WR-90 (wr87e وd8gate)", () => {
    const leaks = leakedCities(SEED, [...SEED, "wr87e", "d8gate"]);
    expect(leaks).toEqual(["d8gate", "wr87e"]);
    expect(describeLeaks(leaks)).toContain("d8gate, wr87e");
  });

  it("حذفُ مدينةٍ مبذورةٍ ليس تسرُّبًا (يحكمُ عليه اختبارُه)", () => {
    expect(leakedCities(SEED, ["JED", "MED"])).toEqual([]);
  });

  it("التكرارُ لا يُضاعِفُ الحكم", () => {
    expect(leakedCities(SEED, [...SEED, "x1", "x1"])).toEqual(["x1"]);
  });
});
