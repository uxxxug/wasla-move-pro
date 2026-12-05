/**
 * الغرض: منفذُ رفضِ العرضِ بعدَ `WR-76` (ADR 0338) — ما يقرّرُه المحوِّلُ قبلَ القاعدة:
 *   ــ رفضُ عرضِ الجولة 0 وحدَه يتبعُه نداءُ `release_circle_priority_if_all_declined`، ونداءُ المُطلِقِ عندَ `released`.
 *   ــ رفضُ عرضِ جولةٍ ≥ 1، أو رفضٌ لم يمسَّ صفًّا: لا نداءَ جديدٌ البتّة (جملةٌ واحدةٌ كما كان).
 *   ــ إخفاقُ نداءِ التحرير أو جوابٌ مشوَّه: الرفضُ يبقى ناجحًا، ولا إطلاق (النافذةُ إلى نهايتِها).
 * الحالة: اختبار وحدة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import type { Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createOfferDecisionPort,
  RELEASE_CIRCLE_PRIORITY_SQL,
} from "../../packages/infrastructure/dispatch/dispatch-adapters.ts";
import type { DriverId, OfferId } from "../../packages/shared/kernel/index.ts";

const ORDER = "11111111-1111-4111-8111-111111111111";
const OFFER = "22222222-2222-4222-8222-222222222222" as OfferId;
const DRIVER = "33333333-3333-4333-8333-333333333333" as DriverId;

function fakeSql(
  rejected: readonly { id: string; order_id: string; round: number }[],
  release: { readonly result?: unknown; readonly throws?: boolean } = {},
) {
  const tagged: string[] = [];
  const unsafe: { text: string; values: readonly unknown[] }[] = [];
  const sql = Object.assign(
    async (strings: TemplateStringsArray) => {
      tagged.push(strings.join("?"));
      return rejected;
    },
    {
      unsafe: async (text: string, values: readonly unknown[] = []) => {
        unsafe.push({ text, values });
        if (release.throws === true) throw new Error("فشلُ اتصالٍ مُصنَّع");
        return [{ r: release.result }];
      },
    },
  );
  return { sql: sql as unknown as Sql, tagged, unsafe };
}

describe("WR-76 — منفذُ الرفضِ والانتقالُ المبكّر", () => {
  it("رفضُ عرضِ الجولة 0 والقاعدةُ حرّرت: نداءُ التحريرِ بمعرّفِ الطلبِ ثمّ الإطلاقُ مرّةً واحدة", async () => {
    const fake = fakeSql([{ id: OFFER, order_id: ORDER, round: 0 }], {
      result: { ok: true, released: true },
    });
    const released: string[] = [];
    const port = createOfferDecisionPort(fake.sql, {
      onCirclePriorityReleased: (o) => released.push(o),
    });
    expect(await port.reject(OFFER, DRIVER)).toEqual({ ok: true, value: true });
    expect(fake.tagged).toHaveLength(1);
    expect(fake.tagged[0]).toContain("status = 'rejected'");
    expect(fake.tagged[0]).toContain("status = 'pending'");
    expect(fake.unsafe).toEqual([{ text: RELEASE_CIRCLE_PRIORITY_SQL, values: [ORDER] }]);
    expect(released).toEqual([ORDER]);
  });

  it("رفضُ عرضِ الجولة 0 والقاعدةُ لم تحرّر (صمتٌ أو قبولٌ باقٍ): لا إطلاق", async () => {
    const fake = fakeSql([{ id: OFFER, order_id: ORDER, round: 0 }], {
      result: { ok: true, released: false },
    });
    const released: string[] = [];
    const port = createOfferDecisionPort(fake.sql, {
      onCirclePriorityReleased: (o) => released.push(o),
    });
    expect(await port.reject(OFFER, DRIVER)).toEqual({ ok: true, value: true });
    expect(fake.unsafe).toHaveLength(1);
    expect(released).toEqual([]);
  });

  it("رفضُ عرضِ جولةٍ ≥ 1: جملةٌ واحدةٌ كما كان ولا نداءَ للتحرير", async () => {
    for (const round of [1, 2, 3]) {
      const fake = fakeSql([{ id: OFFER, order_id: ORDER, round }], {
        result: { ok: true, released: true },
      });
      const released: string[] = [];
      const port = createOfferDecisionPort(fake.sql, {
        onCirclePriorityReleased: (o) => released.push(o),
      });
      expect(await port.reject(OFFER, DRIVER)).toEqual({ ok: true, value: true });
      expect(fake.tagged).toHaveLength(1);
      expect(fake.unsafe).toEqual([]);
      expect(released).toEqual([]);
    }
  });

  it("رفضٌ لم يمسَّ صفًّا (مكرَّرٌ أو لغيرِه): false ولا نداء", async () => {
    const fake = fakeSql([], { result: { ok: true, released: true } });
    const released: string[] = [];
    const port = createOfferDecisionPort(fake.sql, {
      onCirclePriorityReleased: (o) => released.push(o),
    });
    expect(await port.reject(OFFER, DRIVER)).toEqual({ ok: true, value: false });
    expect(fake.unsafe).toEqual([]);
    expect(released).toEqual([]);
  });

  it("إخفاقُ التحريرِ أو جوابٌ مشوَّه: الرفضُ ناجحٌ ولا إطلاق، والإخفاقُ يُسجَّل", async () => {
    const cases: { result?: unknown; throws?: boolean }[] = [
      { throws: true },
      { result: null },
      { result: { released: true } },
      { result: { ok: true, released: "true" } },
    ];
    for (const release of cases) {
      const fake = fakeSql([{ id: OFFER, order_id: ORDER, round: 0 }], release);
      const released: string[] = [];
      const logged: string[] = [];
      const port = createOfferDecisionPort(fake.sql, {
        onCirclePriorityReleased: (o) => released.push(o),
        log: (event) => logged.push(event),
      });
      expect(await port.reject(OFFER, DRIVER)).toEqual({ ok: true, value: true });
      expect(released).toEqual([]);
      if (release.throws === true) expect(logged).toEqual(["circle_first.release_failed"]);
    }
  });

  it("بلا مُطلِق (العاملُ الدوريُّ وحدَه): التحريرُ يُنادى ولا يُرمى شيء", async () => {
    const fake = fakeSql([{ id: OFFER, order_id: ORDER, round: 0 }], {
      result: { ok: true, released: true },
    });
    const port = createOfferDecisionPort(fake.sql);
    expect(await port.reject(OFFER, DRIVER)).toEqual({ ok: true, value: true });
    expect(fake.unsafe).toHaveLength(1);
  });
});
