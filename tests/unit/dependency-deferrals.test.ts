/**
 * الغرض: سوالبُ وموجباتُ حاجزِ سجلِّ تأجيلاتِ التبعيّات (`WR-85`) — بحقائقَ مبذورةٍ
 *   وعلى السجلِّ و`dependabot.yml` الحقيقيَّين.
 * ينتمي إلى: tests/unit
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import {
  DEPENDENCY_DEFERRALS,
  type DependabotIgnore,
  type DependencyDeferral,
  deferralProblems,
  dependabotIgnores,
  dueSoon,
  MAX_DEFERRAL_DAYS,
} from "../../scripts/lib/dependency-deferrals.ts";

const base: DependencyDeferral = {
  id: "x-major",
  kind: "dependabot-ignore",
  directory: "/",
  ecosystem: "npm",
  dependencyName: "x",
  updateTypes: ["version-update:semver-major"],
  reason: "سببٌ مقيسٌ بدليلٍ مكتوبٍ في المستودع",
  exitCriterion: "يُعادُ القياسُ بثلاثِ جولاتٍ ثمّ يُرفَع",
  evidence: "docs/evidence/x.md",
  owner: "@owner",
  decidedOn: "2026-12-01",
  reviewedOn: "2026-12-01",
  reevaluateBy: "2027-01-01",
};
const ignoreX: DependabotIgnore = {
  directory: "/",
  ecosystem: "npm",
  dependencyName: "x",
  updateTypes: ["version-update:semver-major"],
};
const run = (over: Partial<Parameters<typeof deferralProblems>[0]> = {}) =>
  deferralProblems({
    deferrals: [base],
    ignores: [ignoreX],
    fileExists: () => true,
    today: "2026-12-11",
    enforceExpiry: false,
    ...over,
  });

describe("سجلُّ تأجيلاتِ التبعيّات — WR-85", () => {
  test("موجبٌ مبذور: مُدخَلٌ مطابقٌ بنافذةٍ صالحةٍ لا مخالفةَ فيه", () => {
    expect(run()).toEqual([]);
  });

  test("`ignore` بلا مُدخَلٍ يُسقِط", () => {
    const p = run({ deferrals: [] });
    expect(p.map((x) => x.rule)).toEqual(["ignore-without-deferral"]);
  });

  test("مُدخَلٌ بلا `ignore` يُسقِط (لا تأجيلَ ميّتٌ في السجلّ)", () => {
    expect(run({ ignores: [] }).map((x) => x.rule)).toEqual(["deferral-without-ignore"]);
  });

  test("اختلافُ المجلّدِ أو نوعِ التحديثِ لا يُعدُّ تطابقاً", () => {
    const p = run({ ignores: [{ ...ignoreX, directory: "/apps/miniapp" }] });
    expect(p.map((x) => x.rule).sort()).toEqual([
      "deferral-without-ignore",
      "ignore-without-deferral",
    ]);
    const q = run({ ignores: [{ ...ignoreX, updateTypes: ["version-update:semver-minor"] }] });
    expect(q.map((x) => x.rule).sort()).toEqual([
      "deferral-without-ignore",
      "ignore-without-deferral",
    ]);
  });

  test(`نافذةٌ فوقَ ${MAX_DEFERRAL_DAYS} يوماً تُسقِط — لا تأجيلَ إلى الأبد`, () => {
    expect(
      run({ deferrals: [{ ...base, reevaluateBy: "2027-12-01" }] }).map((x) => x.rule),
    ).toEqual(["window"]);
    expect(
      run({ deferrals: [{ ...base, reevaluateBy: "2026-12-01" }] }).map((x) => x.rule),
    ).toEqual(["window"]);
    expect(run({ deferrals: [{ ...base, reviewedOn: "2026-11-01" }] }).map((x) => x.rule)).toEqual([
      "window",
    ]);
  });

  test("دليلٌ مفقودٌ أو شكلٌ معطوبٌ أو معرّفٌ مكرَّرٌ يُسقِط", () => {
    expect(run({ fileExists: () => false }).map((x) => x.rule)).toEqual(["evidence-missing"]);
    expect(run({ deferrals: [{ ...base, owner: "owner" }] }).map((x) => x.rule)).toEqual(["shape"]);
    expect(
      run({ deferrals: [{ ...base, reevaluateBy: "2027/01/01" }] }).map((x) => x.rule),
    ).toEqual(["shape"]);
    expect(run({ deferrals: [base, base] }).map((x) => x.rule)).toContain("duplicate");
  });

  test("الموعدُ المنقضي يُسقِطُ بإنفاذِ الموعدِ وحدَه، ويومُ الموعدِ نفسُه لا يُسقِط", () => {
    expect(run({ today: "2027-01-02" })).toEqual([]);
    expect(run({ today: "2027-01-02", enforceExpiry: true }).map((x) => x.rule)).toEqual([
      "expired",
    ]);
    expect(run({ today: "2027-01-01", enforceExpiry: true })).toEqual([]);
  });

  test("dueSoon ينبّهُ خلالَ النافذةِ ولا ينبّهُ على المنقضي", () => {
    expect(dueSoon([base], "2026-12-20", 14)).toEqual([base]);
    expect(dueSoon([base], "2026-12-01", 14)).toEqual([]);
    expect(dueSoon([base], "2027-01-05", 14)).toEqual([]);
  });

  test("dependabotIgnores يقرأُ المجلّدَ والاسمَ وأنواعَ التحديث", () => {
    const parsed = dependabotIgnores({
      updates: [
        {
          "package-ecosystem": "npm",
          directory: "/",
          ignore: [{ "dependency-name": "x", "update-types": ["b", "a"] }],
        },
        { "package-ecosystem": "github-actions", directory: "/" },
      ],
    });
    expect(parsed).toEqual([
      { directory: "/", ecosystem: "npm", dependencyName: "x", updateTypes: ["a", "b"] },
    ]);
    expect(dependabotIgnores(null)).toEqual([]);
  });

  test("موجبٌ حقيقيّ: السجلُّ و`.github/dependabot.yml` الحاليّان متطابقان", () => {
    const ignores = dependabotIgnores(
      Bun.YAML.parse(readFileSync(".github/dependabot.yml", "utf8")),
    );
    expect(ignores.length).toBeGreaterThan(0);
    const p = deferralProblems({
      deferrals: DEPENDENCY_DEFERRALS,
      ignores,
      fileExists: existsSync,
      today: "2026-12-11",
      enforceExpiry: true,
    });
    expect(p).toEqual([]);
  });

  test("عطلُ EPATCHNOTFOUND مُسجَّلٌ تأجيلاً بموعدٍ لا مراجعةً يدويّةً بلا تاريخ", () => {
    const gap = DEPENDENCY_DEFERRALS.find((d) => d.id === "dependabot-root-npm-epatchnotfound");
    expect(gap?.kind).toBe("tooling-gap");
    expect(gap?.evidence).toBe("docs/evidence/toolchain/DEPENDABOT-NPM-PATCH-20261210.md");
  });
});
