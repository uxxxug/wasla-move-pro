/**
 * الغرض: مُحاكمةُ حكمِ «رفضِ الإقلاعِ متعدّدِ المثيلاتِ» — أنَّ برهانَ `F5-06` القائمَ
 *   اليومَ يسقطُ إن أقلعَت بوّابةٌ، أو خرجَت بصفرٍ، أو سقطَت لسببٍ آخرَ يُخفي الحاجزَ.
 * الحالة: منفَّذٌ.
 * ينتمي إلى: tests/unit
 * لماذا: Docker غيرُ متاحٍ خارجَ CI، فيُقاسُ المنطقُ محلّيّاً ويبقى الرفعُ لـCI.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DECIDED_EVENT_DISTRIBUTION,
  distributionCrossesProcessBoundary,
  EVENT_DISTRIBUTION_MECHANISMS,
} from "../../packages/shared/config/single-instance.ts";
import { rideIsUnlockable } from "../../scripts/f5-06-chaos.ts";
import {
  analyseBoot,
  analyseRefusal,
  INVARIANT_CODE,
  parseComposePs,
  REFUSAL_SERVICES,
  type ServiceObservation,
} from "../../scripts/f5-06-invariant-refusal.ts";

const refused = (service: string): ServiceObservation => ({
  service,
  exitCode: 1,
  logs: `❌ تعذّر إقلاع البوابة:\n   [${INVARIANT_CODE}] خرقُ شرطِ صحّةِ النسخةِ الواحدةِ`,
});

const allRefused = (): ServiceObservation[] => REFUSAL_SERVICES.map((service) => refused(service));

describe("برهانُ رفضِ الإقلاعِ متعدّدِ المثيلاتِ (F5-06 · R-17)", () => {
  test("ثلاثُ بوّاباتٍ رفضَت برمزِ الخرقِ ⇒ لا مخالفةَ", () => {
    expect(analyseRefusal(allRefused())).toEqual([]);
  });

  test("بوّابةٌ لم تخرج ⇒ الإقلاعُ لم يُرفَض", () => {
    const observations = allRefused();
    observations[1] = { service: "gateway-2", exitCode: null, logs: "server listening" };
    expect(analyseRefusal(observations)).toEqual([
      {
        code: "BOOTED_INSTEAD_OF_REFUSING",
        service: "gateway-2",
        detail: "الحاويةُ لم تخرج: الإقلاعُ لم يُرفَض وشرطُ الصحّةِ لم يُنفَّذ",
      },
    ]);
  });

  test("خروجٌ بصفرٍ ⇒ خروجٌ لا رفضٌ", () => {
    const observations = allRefused();
    observations[0] = { service: "gateway-1", exitCode: 0, logs: "bye" };
    expect(analyseRefusal(observations).map((finding) => finding.code)).toEqual(["EXITED_ZERO"]);
  });

  test("سقوطٌ لسببٍ آخرَ بلا رمزِ الخرقِ ⇒ مخالفةٌ لأنَّه يُخفي الحاجزَ", () => {
    const observations = allRefused();
    observations[2] = {
      service: "gateway-3",
      exitCode: 1,
      logs: "InvalidEnvVarError: SUPABASE_URL",
    };
    expect(analyseRefusal(observations).map((finding) => finding.code)).toEqual([
      "INVARIANT_CODE_ABSENT",
    ]);
  });

  test("خدمةٌ غائبةٌ لا يُحكَمُ لها برفضٍ لم يُشاهَد", () => {
    expect(analyseRefusal([refused("gateway-1")]).map((finding) => finding.service)).toEqual([
      "gateway-2",
      "gateway-3",
    ]);
  });

  test("قراءةُ `compose ps` بسطرٍ لكلِّ خدمةٍ وبمصفوفةٍ واحدةٍ سواءٌ", () => {
    const lines =
      '{"Service":"gateway-1","State":"exited","ExitCode":1}\n{"Service":"gateway-2","State":"exited","ExitCode":1}';
    const array =
      '[{"Service":"gateway-1","State":"exited","ExitCode":1},{"Service":"gateway-2","State":"exited","ExitCode":1}]';
    expect(parseComposePs(lines)).toEqual(parseComposePs(array));
    expect(parseComposePs("   ")).toEqual([]);
  });
});

describe("بوّابةُ رحلةِ الفوضى تُقرأُ من قرارِ التوزيعِ لا من البيئةِ", () => {
  test("لا تُفتَحُ الرحلةُ بآليةٍ داخلَ العمليةِ", () => {
    expect(rideIsUnlockable("in-process")).toBe(false);
    expect(rideIsUnlockable(DECIDED_EVENT_DISTRIBUTION)).toBe(
      distributionCrossesProcessBoundary(DECIDED_EVENT_DISTRIBUTION),
    );
  });

  test("لا متغيّرَ بيئةٍ يفتحُ الرحلةَ — الحكمُ دالّةٌ في وسيطِها وحدَه", () => {
    process.env.F5_06_FORCE_RIDE = "1";
    try {
      expect(rideIsUnlockable("in-process")).toBe(false);
    } finally {
      delete process.env.F5_06_FORCE_RIDE;
    }
  });
});

describe("قرارُ المالكِ 2026-10-30 (ADR 0292) ينسخُ تأجيلَ `DEC-14` — مُنفَّذاً آليّاً", () => {
  test("الآليةُ المُقرَّرةُ عابرةٌ للعمليةِ فتُفتَحُ رحلةُ الفوضى — وإضافةُ ثالثةٍ تُسقِطُ هذا فتوجبُ ADR ناسخاً", () => {
    expect(EVENT_DISTRIBUTION_MECHANISMS).toEqual(["in-process", "redis-streams-peer-signal"]);
    expect(DECIDED_EVENT_DISTRIBUTION).toBe("redis-streams-peer-signal");
    expect(rideIsUnlockable(DECIDED_EVENT_DISTRIBUTION)).toBe(true);
  });

  test("`render.yaml` يُعلِنُ نسخةً واحدةً لكلِّ خدمةٍ تُعلِنُ `numInstances`", () => {
    const parsed = Bun.YAML.parse(
      readFileSync("deploy/legacy/render/render.yaml.retired", "utf8"),
    ) as {
      services?: { name?: string; numInstances?: number }[];
    };
    const declared = (parsed.services ?? []).filter(
      (service) => service.numInstances !== undefined,
    );
    expect(declared.length).toBeGreaterThan(0);
    for (const service of declared) {
      expect(service.numInstances).toBe(1);
    }
  });
});

describe("ADR 0292 — برهانُ الإقلاعِ متعدّدِ النسخِ (الوجهُ المقابلُ للرفض)", () => {
  const running = (service: string, logs = "gateway.listening") => ({
    service,
    exitCode: null,
    logs,
  });

  test("ثلاثٌ قائمةٌ بلا رمزِ خرقٍ ⇒ لا ملاحظة", () => {
    expect(analyseBoot(["gateway-1", "gateway-2", "gateway-3"].map((s) => running(s)))).toEqual([]);
  });

  test("رمزُ الخرقِ في سجلِّ واحدةٍ يُسقِطُ البرهانَ ولو بقيَت قائمة", () => {
    const findings = analyseBoot([
      running("gateway-1"),
      running("gateway-2", "SINGLE_INSTANCE_INVARIANT"),
      running("gateway-3"),
    ]);
    expect(findings.map((finding) => finding.code)).toEqual(["INVARIANT_REFUSED"]);
  });

  test("خروجٌ أو غيابٌ ⇒ ملاحظةٌ لكلِّ خدمة", () => {
    const findings = analyseBoot([
      running("gateway-1"),
      { service: "gateway-2", exitCode: 1, logs: "" },
    ]);
    expect(findings.map((finding) => `${finding.service}:${finding.code}`)).toEqual([
      "gateway-2:EXITED_INSTEAD_OF_BOOTING",
      "gateway-3:SERVICE_MISSING",
    ]);
  });
});
