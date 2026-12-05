/**
 * الغرض: حاجزٌ يمنعُ هجرةً جديدةً طابعُها لا يتجاوزُ أكبرَ طابعٍ قائمٍ في الأصل.
 * الحالة: منفّذ فعلياً — أداةُ تحقّقٍ، ليست منطقَ أعمالٍ. البند `WR-81`.
 * ينتمي إلى: scripts
 * يستخدمه: خطوةٌ مسمّاةٌ في `verify` (`.github/workflows/ci.yml`) و`tests/unit/check-migration-order.test.ts`.
 *
 * لماذا؟ لا سجلَّ هجراتٍ في القاعدة (`ADR 0068`، والقاعدةُ 0.4)، والإنتاجُ يُطبِّقُ
 * بـ`scripts/migrate.ts --from <آخرُ طابعٍ مُطبَّقٍ>` وهوَ حدٌّ **حصريٌّ نصّيٌّ**. فهجرةٌ
 * جديدةٌ طابعُها **أصغرُ** من آخرِ مُطبَّقٍ تُتخطّى في الإنتاجِ صامتةً، وتمرُّ في CI لأنَّ
 * CI يُطبِّقُ السلسلةَ كلَّها على قاعدةٍ فارغة.
 *
 * والخطرُ ليسَ نظريًّا: منذُ `WR-64` صارَت الطوابعُ **أرقامًا تسلسليّةً** لا تواريخَ
 * (`20261201…` إلى `20261212120000` كُتِبَت بينَ 2026-11-30 و2026-12-03)؛ فهجرةٌ تالية
 * تُسمّى بتاريخِ يومِها الحقيقيِّ (`20261204…`) تقعُ قبلَ ما طُبِّقَ فتُتخطّى. انظرْ
 * `docs/evidence/architecture/WR-81-migration-order-20261203.md`.
 *
 * الحكم: كلُّ ملفٍّ **مُضافٍ** في المدى تحتَ `supabase/migrations/` يجبُ أن يكونَ طابعُه
 * (أوّلُ 14 خانةً) أكبرَ تمامًا من أكبرِ طابعٍ في الأصل، وألّا يتكرّرَ طابعٌ بين المضافات.
 * والمدى يُحَلُّ كما يُحَلُّ في `check-state-sync.ts`؛ وتعذُّرُه خروجٌ `3` لا نجاح.
 */

import { execFileSync } from "node:child_process";
import { resolveRange } from "./check-state-sync.ts";

export const MIGRATIONS_PREFIX = "supabase/migrations/";
const STAMP = /^(\d{14})_[a-z0-9_]+\.sql$/;

export interface OrderProblem {
  readonly file: string;
  readonly detail: string;
}

function stampOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const match = STAMP.exec(name);
  return match ? (match[1] ?? null) : null;
}

/** حكمٌ نقيٌّ: أسماءُ الأصلِ، والمضافاتُ في المدى. */
export function evaluateMigrationOrder(
  baseFiles: readonly string[],
  addedFiles: readonly string[],
): { readonly baseMax: string | null; readonly problems: readonly OrderProblem[] } {
  const baseStamps = baseFiles.map(stampOf).filter((s): s is string => s !== null);
  const baseMax = baseStamps.length === 0 ? null : ([...baseStamps].sort().at(-1) ?? null);
  const problems: OrderProblem[] = [];
  const seen = new Map<string, string>();
  for (const file of addedFiles) {
    if (!file.endsWith(".sql")) continue;
    const stamp = stampOf(file);
    if (stamp === null) {
      problems.push({ file, detail: "اسمٌ بلا طابعٍ من 14 خانةً ثمّ `_` ثمّ اسمٍ بحروفٍ صغيرة" });
      continue;
    }
    if (baseMax !== null && stamp <= baseMax) {
      problems.push({
        file,
        detail: `الطابعُ ${stamp} لا يتجاوزُ أكبرَ طابعٍ قائمٍ ${baseMax}؛ فـ\`migrate.ts --from ${baseMax}\` يتخطّاه في الإنتاج`,
      });
    }
    const prior = seen.get(stamp);
    if (prior !== undefined) problems.push({ file, detail: `الطابعُ ${stamp} مكرّرٌ مع ${prior}` });
    else seen.set(stamp, file);
  }
  return { baseMax, problems };
}

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

function lines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

if (import.meta.main) {
  const range = resolveRange(undefined, undefined, process.env, git);
  if (range === null) {
    console.error(
      "✗ ترتيبُ الهجرات: لا مدى يُحَلّ (لا BASE_SHA صالح ولا أصلَ في main) — غيرُ قابلٍ للتحقّق.",
    );
    process.exit(3);
  }
  const baseFiles = lines(git(["ls-tree", "--name-only", range.base, MIGRATIONS_PREFIX]));
  const added = lines(
    git([
      "diff",
      "--name-only",
      "--diff-filter=A",
      range.base,
      range.head,
      "--",
      MIGRATIONS_PREFIX,
    ]),
  );
  const { baseMax, problems } = evaluateMigrationOrder(baseFiles, added);
  if (problems.length > 0) {
    console.error(
      `✗ ترتيبُ الهجرات: ${problems.length} مشكلة (أكبرُ طابعٍ في الأصل ${baseMax ?? "—"}):`,
    );
    for (const p of problems) console.error(`  - ${p.file}: ${p.detail}`);
    console.error("  والعلاجُ إعادةُ تسميةِ الملفِّ بطابعٍ أكبر — لا تعديلُ الحاجز.");
    process.exit(1);
  }
  console.log(
    `✓ ترتيبُ الهجرات: ${added.length} مضافةٌ في المدى، كلُّها بعدَ أكبرِ طابعٍ قائمٍ (${baseMax ?? "—"}).`,
  );
}
