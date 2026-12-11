/**
 * الغرض: سجلُّ تأجيلاتِ التبعيّاتِ بموعدِ إعادةِ تقييمٍ مُلزِم (`WR-85`).
 *   كلُّ `ignore` في `.github/dependabot.yml` وكلُّ عطلٍ مقيسٍ في أداةِ التحديثِ
 *   (`EPATCHNOTFOUND` في مُدخَلِ الجذر) قرارٌ مؤقّتٌ له دليلٌ ومالكٌ وتاريخُ انتهاء.
 *   والتأجيلُ الذي يمضي تاريخُه **يُسقِطُ** سيرَ العملِ الدوريَّ
 *   (`.github/workflows/dependency-deferrals.yml`) بدلَ «مراجعةٍ يدويّةٍ أسبوعيّة» لا يقيسُها شيء.
 * الحالة: منفّذ فعلياً — 2026-12-11.
 * ينتمي إلى: scripts/lib
 * يستخدمه: scripts/check-dependency-deferrals.ts · tests/unit/dependency-deferrals.test.ts
 *
 * ## القواعد
 * ١. تطابقٌ في الاتجاهَين: كلُّ `ignore` في `dependabot.yml` له مُدخَلٌ هنا، وكلُّ مُدخَلٍ
 *    من نوعِ `dependabot-ignore` له `ignore` هناك (المجلّدُ والاسمُ وأنواعُ التحديث).
 * ٢. النافذةُ لا تتجاوزُ `MAX_DEFERRAL_DAYS` من آخرِ مراجعة: لا تأجيلَ «إلى الأبد» بتاريخٍ بعيد.
 * ٣. الدليلُ ملفٌّ موجودٌ في المستودع، والمالكُ `@handle`.
 * ٤. التمديدُ مراجعةٌ جديدةٌ مقيسة: يُحدَّثُ `reviewedOn` و`reevaluateBy` معَ سطرٍ في الدليل،
 *    لا تعديلُ التاريخِ وحدَه.
 */

export const MAX_DEFERRAL_DAYS = 90;

export type DeferralKind = "dependabot-ignore" | "tooling-gap";

export interface DependencyDeferral {
  readonly id: string;
  readonly kind: DeferralKind;
  /** مجلّدُ مُدخَلِ Dependabot (`/` أو `/apps/miniapp`). */
  readonly directory: string;
  readonly ecosystem: "npm" | "github-actions" | "docker";
  /** لـ`dependabot-ignore` وحدَه: الاسمُ وأنواعُ التحديثِ كما في `dependabot.yml` حرفاً. */
  readonly dependencyName: string | null;
  readonly updateTypes: readonly string[];
  readonly reason: string;
  /** ما يُقاسُ عندَ إعادةِ التقييم، وما يرفعُ التأجيل. */
  readonly exitCriterion: string;
  readonly evidence: string;
  readonly owner: string;
  /** أوّلُ قرار (YYYY-MM-DD). */
  readonly decidedOn: string;
  /** آخرُ مراجعةٍ مقيسة (YYYY-MM-DD). */
  readonly reviewedOn: string;
  /** موعدُ إعادةِ التقييمِ الملزِم (YYYY-MM-DD). */
  readonly reevaluateBy: string;
}

export const DEPENDENCY_DEFERRALS: readonly DependencyDeferral[] = [
  {
    id: "preact-11-root",
    kind: "dependabot-ignore",
    directory: "/",
    ecosystem: "npm",
    dependencyName: "preact",
    updateTypes: ["version-update:semver-major"],
    reason:
      "preact 11.2.0 قِيسَ في 2026-12-10: وسيطُ Slow 4G لسطحِ الراكبِ 1864 → 1940 ms والحدُّ 2000، فيضيعُ هامشُ ≥ 100 ms (ADR 0258). #7 جاءَ من هذا المُدخَل.",
    exitCriterion:
      "إعادةُ `scripts/measure-tti.ts` بثلاثِ جولاتٍ متناوبةٍ على أحدثِ preact 11: الوسيطُ ≤ 1900 ms ⇒ يُرفَعُ التجاهلُ ويُرقّى في طلبٍ منفرد؛ وإلّا تمديدٌ بقياسٍ جديدٍ في الدليل.",
    evidence: "docs/evidence/toolchain/PREACT-11-20261210.md",
    owner: "@uxxxug",
    decidedOn: "2026-12-10",
    reviewedOn: "2026-12-10",
    reevaluateBy: "2027-01-12",
  },
  {
    id: "preact-11-miniapp",
    kind: "dependabot-ignore",
    directory: "/apps/miniapp",
    ecosystem: "npm",
    dependencyName: "preact",
    updateTypes: ["version-update:semver-major"],
    reason: "القياسُ نفسُه (#5 جاءَ من هذا المُدخَل).",
    exitCriterion: "كمُدخَلِ الجذر: يُرفَعانِ معاً.",
    evidence: "docs/evidence/toolchain/PREACT-11-20261210.md",
    owner: "@uxxxug",
    decidedOn: "2026-12-10",
    reviewedOn: "2026-12-10",
    reevaluateBy: "2027-01-12",
  },
  {
    id: "vite-major-miniapp",
    kind: "dependabot-ignore",
    directory: "/apps/miniapp",
    ecosystem: "npm",
    dependencyName: "vite",
    updateTypes: ["version-update:semver-major"],
    reason:
      "قُرِّرَ في 2026-09-17 لـvite 8 (Rolldown) بعدَ سقوطِ ميزانيّةِ الأداء. ثمّ صارَ التطبيقُ على vite ^8.3.2 فعلاً، فالتجاهلُ اليومَ يحجبُ الإصدارَ الرئيسَ **التالي** بلا قياسٍ له — سببٌ قديمٌ يجبُ أن يُعادَ تقييمُه قريباً.",
    exitCriterion:
      "قراءةُ أحدثِ إصدارٍ رئيسٍ لـvite: إن لم يوجد بعدَ 8 ⇒ يُرفَعُ التجاهلُ (لا شيءَ يُحجَب)؛ وإن وُجِد ⇒ بناءٌ و`check-performance-budget.ts` و`measure-first-paint.ts` عليه، ثمّ رفعٌ أو تمديدٌ بقياس.",
    evidence: "docs/evidence/toolchain/D-09-20260917.md",
    owner: "@uxxxug",
    decidedOn: "2026-09-17",
    reviewedOn: "2026-12-11",
    reevaluateBy: "2027-01-12",
  },
  {
    id: "vitejs-plugin-react-major-miniapp",
    kind: "dependabot-ignore",
    directory: "/apps/miniapp",
    ecosystem: "npm",
    dependencyName: "@vitejs/plugin-react",
    updateTypes: ["version-update:semver-major"],
    reason:
      "صفقةٌ واحدةٌ معَ vite (يشترطُ `vite` في `peerDependencies`)؛ التطبيقُ على ^6.1.1 فعلاً، فالتجاهلُ يحجبُ الرئيسَ التالي.",
    exitCriterion: "كمُدخَلِ vite: يُرفَعانِ أو يُمدَّدانِ معاً.",
    evidence: "docs/evidence/toolchain/D-09-20260917.md",
    owner: "@uxxxug",
    decidedOn: "2026-09-17",
    reviewedOn: "2026-12-11",
    reevaluateBy: "2027-01-12",
  },
  {
    id: "dependabot-root-npm-epatchnotfound",
    kind: "tooling-gap",
    directory: "/",
    ecosystem: "npm",
    dependencyName: null,
    updateTypes: [],
    reason:
      "مُحدِّثُ npm في Dependabot لا يجلبُ `patches/`، وnpm 12 يرفضُ `patchedDependencies` بلا ملفِّها (`EPATCHNOTFOUND` على `patches/postgres@3.4.9.patch`)، فلا طلبَ ترقيةٍ آليّاً لمُدخَلِ الجذر. الرقعةُ لازمة (D7 · ADR 0286). والتعويضُ: `check-dependency-advisories.ts` في كلِّ CI، و`bun outdated` للجذرِ في ملخّصِ السيرِ الدوريِّ كلَّ أسبوع.",
    exitCriterion:
      "قراءةُ أحدثِ تشغيلِ «Dependabot Updates» لمُدخَلِ الجذر: بلا `EPATCHNOTFOUND` ⇒ يُغلَق؛ أو إزالةُ الحاجةِ إلى الرقعةِ (إصدارُ postgres يُصلحُ D7 باختبارَي `postgres-terminate-survival` و`pg-connect-phase-outage`)؛ وإلّا تمديدٌ بسطرٍ مؤرَّخٍ في الدليل.",
    evidence: "docs/evidence/toolchain/DEPENDABOT-NPM-PATCH-20261210.md",
    owner: "@uxxxug",
    decidedOn: "2026-12-10",
    reviewedOn: "2026-12-11",
    reevaluateBy: "2027-01-12",
  },
];

export interface DependabotIgnore {
  readonly directory: string;
  readonly ecosystem: string;
  readonly dependencyName: string;
  readonly updateTypes: readonly string[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
}

function ecosystemOf(name: string): string {
  return name === "npm" ? "npm" : name;
}

/** يستخرجُ `ignore` من `dependabot.yml` بعدَ تحليلِه (أيِّ محلِّلِ YAML). */
export function dependabotIgnores(config: unknown): DependabotIgnore[] {
  const updates = (config as { updates?: unknown })?.updates;
  if (!Array.isArray(updates)) return [];
  const out: DependabotIgnore[] = [];
  for (const update of updates) {
    const u = update as {
      "package-ecosystem"?: string;
      directory?: string;
      ignore?: { "dependency-name"?: string; "update-types"?: string[] }[];
    };
    for (const rule of u.ignore ?? []) {
      out.push({
        directory: u.directory ?? "",
        ecosystem: ecosystemOf(u["package-ecosystem"] ?? ""),
        dependencyName: rule["dependency-name"] ?? "",
        updateTypes: [...(rule["update-types"] ?? [])].sort(),
      });
    }
  }
  return out;
}

function ignoreKey(i: {
  directory: string;
  ecosystem: string;
  dependencyName: string | null;
  updateTypes: readonly string[];
}): string {
  return `${i.ecosystem}|${i.directory}|${i.dependencyName}|${[...i.updateTypes].sort().join(",")}`;
}

export interface DeferralProblem {
  readonly id: string;
  readonly rule:
    | "shape"
    | "window"
    | "evidence-missing"
    | "ignore-without-deferral"
    | "deferral-without-ignore"
    | "duplicate"
    | "expired";
  readonly detail: string;
}

export interface DeferralInputs {
  readonly deferrals: readonly DependencyDeferral[];
  readonly ignores: readonly DependabotIgnore[];
  readonly fileExists: (path: string) => boolean;
  /** YYYY-MM-DD بتوقيتِ UTC. */
  readonly today: string;
  /** صحيحٌ في السيرِ الدوريّ: التأجيلُ المنتهي يُسقِط. */
  readonly enforceExpiry: boolean;
}

export function deferralProblems(input: DeferralInputs): DeferralProblem[] {
  const problems: DeferralProblem[] = [];
  const ids = new Set<string>();
  const ignoreKeys = new Set(input.ignores.map(ignoreKey));
  const deferralKeys = new Set<string>();
  for (const d of input.deferrals) {
    if (ids.has(d.id)) problems.push({ id: d.id, rule: "duplicate", detail: "معرّفٌ مكرَّر" });
    ids.add(d.id);
    // يُسجَّلُ المفتاحُ قبلَ فحصِ الشكلِ كي لا يُبلَّغَ عن `ignore` مطابقٍ كأنَّه بلا مُدخَل.
    if (d.kind === "dependabot-ignore") deferralKeys.add(ignoreKey(d));
    const datesOk = [d.decidedOn, d.reviewedOn, d.reevaluateBy].every((x) => DATE.test(x));
    if (
      !datesOk ||
      !/^@[A-Za-z0-9-]+$/.test(d.owner) ||
      d.reason.trim().length < 20 ||
      d.exitCriterion.trim().length < 20
    ) {
      problems.push({
        id: d.id,
        rule: "shape",
        detail: "تاريخٌ بغيرِ YYYY-MM-DD أو مالكٌ بلا @ أو سببٌ/معيارُ خروجٍ أقصرُ من 20 حرفاً",
      });
      continue;
    }
    if (
      d.kind === "dependabot-ignore" &&
      (d.dependencyName === null || d.updateTypes.length === 0)
    ) {
      problems.push({ id: d.id, rule: "shape", detail: "تجاهلٌ بلا اسمِ تبعيّةٍ أو أنواعِ تحديث" });
    }
    const window = dayNumber(d.reevaluateBy) - dayNumber(d.reviewedOn);
    if (
      dayNumber(d.reviewedOn) < dayNumber(d.decidedOn) ||
      window <= 0 ||
      window > MAX_DEFERRAL_DAYS
    ) {
      problems.push({
        id: d.id,
        rule: "window",
        detail: `النافذةُ من آخرِ مراجعةٍ ${window} يوماً — المسموحُ 1..${MAX_DEFERRAL_DAYS}، ولا مراجعةَ قبلَ القرار`,
      });
    }
    if (!input.fileExists(d.evidence)) {
      problems.push({
        id: d.id,
        rule: "evidence-missing",
        detail: `الدليلُ ${d.evidence} غيرُ موجود`,
      });
    }
    if (d.kind === "dependabot-ignore") {
      if (!ignoreKeys.has(ignoreKey(d))) {
        problems.push({
          id: d.id,
          rule: "deferral-without-ignore",
          detail: `لا \`ignore\` مطابقاً في dependabot.yml (${d.directory} · ${d.dependencyName})`,
        });
      }
    }
    if (input.enforceExpiry && dayNumber(input.today) > dayNumber(d.reevaluateBy)) {
      problems.push({
        id: d.id,
        rule: "expired",
        detail: `انتهى موعدُ إعادةِ التقييمِ ${d.reevaluateBy} — يُقاسُ: ${d.exitCriterion}`,
      });
    }
  }
  for (const i of input.ignores) {
    if (!deferralKeys.has(ignoreKey(i))) {
      problems.push({
        id: `${i.directory}:${i.dependencyName}`,
        rule: "ignore-without-deferral",
        detail: "`ignore` في dependabot.yml بلا مُدخَلٍ في سجلِّ التأجيلات (سببٌ ودليلٌ ومالكٌ وموعد)",
      });
    }
  }
  return problems;
}

/** التأجيلاتُ التي يحلُّ موعدُها خلالَ `days` يوماً — تنبيهٌ لا إسقاط. */
export function dueSoon(
  deferrals: readonly DependencyDeferral[],
  today: string,
  days: number,
): DependencyDeferral[] {
  const t = dayNumber(today);
  return deferrals.filter((d) => {
    const left = dayNumber(d.reevaluateBy) - t;
    return left >= 0 && left <= days;
  });
}
