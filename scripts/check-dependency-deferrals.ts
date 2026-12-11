#!/usr/bin/env bun
/**
 * الغرض: حاجزُ سجلِّ تأجيلاتِ التبعيّات (`WR-85`).
 *   بلا وسيط (سلسلةُ `ci`): التطابقُ معَ `.github/dependabot.yml` وشكلُ كلِّ مُدخَلٍ ونافذتُه ودليلُه.
 *   `--enforce-expiry` (السيرُ الدوريّ `dependency-deferrals.yml`): ويُسقِطُ أيضاً على كلِّ تأجيلٍ مضى موعدُه.
 * الحالة: منفّذ فعلياً — 2026-12-11.
 * ينتمي إلى: scripts
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEPENDENCY_DEFERRALS,
  deferralProblems,
  dependabotIgnores,
  dueSoon,
  MAX_DEFERRAL_DAYS,
} from "./lib/dependency-deferrals.ts";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const known = new Set(["--enforce-expiry"]);
const unknown = args.filter((a) => !known.has(a) && !a.startsWith("--today="));
if (unknown.length > 0) {
  console.error(
    `وسيطٌ غيرُ معروفٍ (${unknown.join(" ")}) — المقبول: [--enforce-expiry] [--today=YYYY-MM-DD]`,
  );
  process.exit(2);
}
const enforceExpiry = args.includes("--enforce-expiry");
const today =
  args.find((a) => a.startsWith("--today="))?.slice("--today=".length) ??
  new Date().toISOString().slice(0, 10);

const config = Bun.YAML.parse(readFileSync(resolve(root, ".github/dependabot.yml"), "utf8"));
const ignores = dependabotIgnores(config);
const problems = deferralProblems({
  deferrals: DEPENDENCY_DEFERRALS,
  ignores,
  fileExists: (p) => existsSync(resolve(root, p)),
  today,
  enforceExpiry,
});

for (const d of dueSoon(DEPENDENCY_DEFERRALS, today, 14)) {
  console.log(`::warning::تأجيلُ ${d.id} يحلُّ موعدُه ${d.reevaluateBy} — ${d.exitCriterion}`);
}

if (problems.length > 0) {
  console.error(
    `✗ سجلُّ تأجيلاتِ التبعيّات: ${problems.length} مخالفة${enforceExpiry ? " (بإنفاذِ الموعد)" : ""}:`,
  );
  for (const p of problems) console.error(`  • [${p.rule}] ${p.id}: ${p.detail}`);
  console.error(
    "  العلاج: يُقاسُ معيارُ الخروجِ ويُرفَعُ التأجيل، أو يُمدَّدُ بمراجعةٍ مقيسةٍ (reviewedOn + سطرٌ في الدليل) — لا بتعديلِ التاريخِ وحدَه.",
  );
  process.exit(1);
}

console.log(
  `✓ ${DEPENDENCY_DEFERRALS.length} تأجيلاً، كلُّ \`ignore\` (${ignores.length}) مُسجَّلٌ بسببٍ ودليلٍ ومالكٍ وموعدٍ ≤ ${MAX_DEFERRAL_DAYS} يوماً${enforceExpiry ? `، ولا موعدَ مضى (اليوم ${today})` : ""}.`,
);
