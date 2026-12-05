/**
 * الغرض: إثباتُ أنَّ رصدَ الصيانةِ الخلفيّةِ في اختبارِ الصمودِ (`BUG-017`) يُقرأُ من قائمةِ
 *   `oid` محفوظةٍ بدوالِّ `pg_stat_get_*_count` المباشرة، لا من `pg_stat_user_tables`
 *   الذي يمسحُ `pg_class` داخلَ نافذةِ القياس، وأنَّ الالتقاطَ والإفشالَ باقيانِ كما هما.
 * الحالة: مُختبَرٌ — بوّابةُ CI.
 * ينتمي إلى: tests/unit
 * يُستخدم من: `bun test` وخطوةُ «تحقّق» في CI.
 * الحاكم: `WR-64` · docs/trust-network/HANDOFF_STATE.md («مانعُ الدفعة 3: ride-soak»).
 *
 * ## وما لا يقيسُه هذا الملفُّ عن قصدٍ
 * ــ **لا يقيسُ صدقَ العدّاداتِ على قاعدةٍ حقيقيّة**: ذاكَ في `tests/e2e/ride-soak.test.ts`،
 *    إذ يُقارَنُ جمعُ القائمةِ بجمعِ `pg_stat_user_tables` بعدَ الحدِّ الأخير.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import type { Sql } from "../../packages/infrastructure/db/client.ts";
import {
  maintenanceJobsBetween,
  maintenanceJobsRan,
  readMaintenanceJobs,
  readMaintenanceTableOids,
} from "../support/engine-work.ts";

interface Recorded {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** عميلٌ مزدوجٌ يسجّلُ كلَّ جملةٍ ويُعيدُ ما يُملى عليه لكلِّ نداءٍ بالترتيب. */
function fakeSql(responses: readonly unknown[][]): { sql: Sql; calls: Recorded[] } {
  const calls: Recorded[] = [];
  let next = 0;
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("$?"), values });
    const response = responses[next] ?? [];
    next += 1;
    return Promise.resolve(response);
  };
  return { sql: tag as unknown as Sql, calls };
}

const counters = (autovacuum: string, autoanalyze: string, tables: number) => [
  { autovacuum, autoanalyze, tables },
];

describe("(أ) قائمةُ الجداولِ تُستخرَجُ مرّةً من `pg_stat_user_tables`", () => {
  it("تُعيدُ `relid` نصوصًا مرتّبةً بعدَ مسحِ اللقطة", async () => {
    const { sql, calls } = fakeSql([[], [{ relid: "16384" }, { relid: "4294967000" }]]);
    expect(await readMaintenanceTableOids(sql)).toEqual(["16384", "4294967000"]);
    expect(calls[0]?.text).toContain("pg_stat_clear_snapshot()");
    expect(calls[1]?.text).toContain("from pg_stat_user_tables");
    expect(calls[1]?.text).toContain("order by relid");
  });

  it("قاعدةٌ بلا جدولِ مستخدمٍ ⇒ رفضٌ صريحٌ لا رصدٌ فارغٌ يُخضِرُ", async () => {
    const { sql } = fakeSql([[], []]);
    await expect(readMaintenanceTableOids(sql)).rejects.toThrow("لا جدولَ مستخدمٍ");
  });
});

describe("(ب) القراءةُ عندَ الحدودِ لا تلمسُ `pg_stat_user_tables` ولا `pg_class`", () => {
  it("جملةٌ واحدةٌ بالدالّتَينِ المباشرتَينِ على القائمةِ المحفوظةِ وحدَها", async () => {
    const oids = ["16384", "16390", "4294967000"];
    const { sql, calls } = fakeSql([[], counters("7", "11", 3)]);
    const jobs = await readMaintenanceJobs(sql, oids);
    expect(jobs).toEqual({ autovacuumCount: 7n, autoanalyzeCount: 11n });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.text).toContain("pg_stat_clear_snapshot()");
    const read = calls[1];
    expect(read?.text).toContain("pg_stat_get_autovacuum_count(t.relid::oid)");
    expect(read?.text).toContain("pg_stat_get_autoanalyze_count(t.relid::oid)");
    expect(read?.text).toContain("coalesce(sum(");
    expect(read?.text).toContain("::text[]) as t(relid)");
    for (const call of calls) {
      expect(call.text).not.toContain("pg_stat_user_tables");
      expect(call.text).not.toContain("pg_stat_all_tables");
      expect(call.text).not.toContain("pg_class");
    }
    expect(read?.values).toEqual([oids]);
  });

  it("جمعٌ يتجاوزُ مدى `int` يُقرأُ `BigInt` بلا فقد", async () => {
    const { sql } = fakeSql([[], counters("9223372036854775807", "0", 1)]);
    expect(await readMaintenanceJobs(sql, ["16384"])).toEqual({
      autovacuumCount: 9223372036854775807n,
      autoanalyzeCount: 0n,
    });
  });

  it("قائمةٌ فارغةٌ ⇒ رفضٌ قبلَ أيِّ نداء، وعددٌ مقروءٌ لا يطابقُ القائمةَ ⇒ رفض", async () => {
    const empty = fakeSql([]);
    await expect(readMaintenanceJobs(empty.sql, [])).rejects.toThrow("فارغةٌ");
    expect(empty.calls).toHaveLength(0);
    const short = fakeSql([[], counters("0", "0", 1)]);
    await expect(readMaintenanceJobs(short.sql, ["1", "2"])).rejects.toThrow("الرصدُ ناقصٌ");
    const none = fakeSql([[], []]);
    await expect(readMaintenanceJobs(none.sql, ["1"])).rejects.toThrow("لم تُعِدْ");
  });
});

describe("(ج) و(د) الالتقاطُ بينَ حدَّينِ بالمسارِ الجديدِ نفسِه", () => {
  async function windowOf(start: [string, string], end: [string, string]) {
    const oids = ["16384", "16390"];
    const { sql } = fakeSql([[], counters(...start, 2), [], counters(...end, 2)]);
    const before = await readMaintenanceJobs(sql, oids);
    const after = await readMaintenanceJobs(sql, oids);
    return maintenanceJobsBetween(before, after);
  }

  it("autovacuum واحدٌ داخلَ النافذةِ ⇒ يُلتقَطُ فيُبطِلُ القياس", async () => {
    const diff = await windowOf(["4", "9"], ["5", "9"]);
    expect(diff).toEqual({ autovacuumCount: 1n, autoanalyzeCount: 0n });
    expect(maintenanceJobsRan(diff)).toBe(true);
  });

  it("autoanalyze واحدٌ داخلَ النافذةِ ⇒ يُلتقَطُ فيُبطِلُ القياس", async () => {
    const diff = await windowOf(["4", "9"], ["4", "10"]);
    expect(diff).toEqual({ autovacuumCount: 0n, autoanalyzeCount: 1n });
    expect(maintenanceJobsRan(diff)).toBe(true);
  });

  it("عدّاداتٌ ساكنةٌ (ومنها الصفرُ في CI) ⇒ لا فشلَ زائف", async () => {
    expect(maintenanceJobsRan(await windowOf(["0", "0"], ["0", "0"]))).toBe(false);
    expect(maintenanceJobsRan(await windowOf(["4", "9"], ["4", "9"]))).toBe(false);
  });
});

describe("موضعُ الاستخراجِ في اختبارِ الصمودِ نفسِه", () => {
  const soak = readFileSync(new URL("../e2e/ride-soak.test.ts", import.meta.url), "utf8");

  it("القائمةُ تُستخرَجُ عندَ الحدِّ الأوّلِ قبلَ سكونِه، والقراءاتُ كلُّها بها", () => {
    const extract = soak.indexOf("maintenanceTableOids = await readMaintenanceTableOids(sql)");
    const settle = soak.indexOf("await settleEngineWork(sql)", extract);
    const read = soak.indexOf("await readMaintenanceJobs(sql, maintenanceTableOids)", settle);
    expect(extract).toBeGreaterThan(-1);
    expect(soak).toMatch(/if \(ride \+ 1 === WORK_BLOCK_RIDES\) \{\s+maintenanceTableOids = /);
    expect(settle).toBeGreaterThan(extract);
    expect(read).toBeGreaterThan(settle);
    expect(soak).not.toMatch(/readMaintenanceJobs\(sql\)/);
  });

  it("الشرطُ والإفشالُ باقيانِ: الحدّانِ 10 و30، والميزانياتُ كما هي", () => {
    expect(soak).toContain("maintenance.get(WORK_BLOCK_RIDES)");
    expect(soak).toContain("maintenance.get(RIDES)");
    expect(soak).toContain("if (maintenanceJobsRan(pollutedMaintenance)) {");
    expect(soak).toContain("expect(finalTableOids).toEqual(maintenanceTableOids)");
  });
});
