/**
 * الغرض: إثباتُ أنَّ ربطَ طلبِ بديلِ Wasla Move باليومِ لم يعُدْ «أطلِقْ وانسَ» — WR-68 (ADR 0330):
 *   ــ النجاحُ من المحاولةِ الأولى ⇒ نداءٌ واحدٌ ولا انتظار.
 *   ــ العطلُ العابرُ (شبكة · 5xx · 429 · ردٌّ تالف · رميُ استثناء) ⇒ إعادةٌ بالمهلِ المعلَنةِ ثمَّ نجاح.
 *   ــ الرفضُ النهائيُّ من الخادم ⇒ توقّفٌ فوريٌّ بلا إعادة (الحكمُ لا يتغيّرُ بالتكرار).
 *   ــ نفادُ الإعادات ⇒ `gave_up` بعدَ أربعةِ نداءاتٍ بالضبط، والجسمُ نفسُه في كلِّ نداء.
 *   ــ المركِّبُ يستعملُ الدالّةَ ويلتقطُ الرفضَ فلا خطأَ غيرَ مُعالَج.
 * الحالة: اختبار فعلي (وحدة؛ الخادمُ متساوي القوّةِ مقيسٌ في `tests/integration/wr-66-mobility-routines.test.ts`).
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  linkMoveOrderReliably,
  MOVE_LINK_RETRY_DELAYS_MS,
  type MobilityCommand,
  type MobilityOutcome,
} from "./mobility-api.ts";

const COMMAND = {
  command: "day.link_move_order",
  day_id: "11111111-1111-4111-8111-111111111111",
  order_id: "22222222-2222-4222-8222-222222222222",
} as const;

function scripted(outcomes: readonly (MobilityOutcome | Error)[]) {
  const calls: MobilityCommand[] = [];
  const waits: number[] = [];
  let index = 0;
  const run = async (command: MobilityCommand): Promise<MobilityOutcome> => {
    calls.push(command);
    const next = outcomes[Math.min(index, outcomes.length - 1)];
    index += 1;
    if (next instanceof Error) throw next;
    return next as MobilityOutcome;
  };
  const wait = async (ms: number) => {
    waits.push(ms);
  };
  return { run, wait, calls, waits };
}

const DONE: MobilityOutcome = { kind: "done" };
const NET: MobilityOutcome = { kind: "failed", failure: "failed" };

describe("WR-68 — ربطُ طلبِ البديلِ بإعادةٍ محدودة", () => {
  it("ينجحُ من المحاولةِ الأولى بنداءٍ واحدٍ ولا انتظار", async () => {
    const s = scripted([DONE]);
    expect(await linkMoveOrderReliably(s.run, COMMAND, s.wait)).toBe("linked");
    expect(s.calls).toEqual([COMMAND]);
    expect(s.waits).toEqual([]);
  });

  it("العطلُ العابرُ بأنواعِه يُعادُ بالمهلِ المعلَنةِ ثمَّ ينجح", async () => {
    const s = scripted([
      NET,
      { kind: "failed", failure: "rate_limited" },
      new Error("chunk"),
      DONE,
    ]);
    expect(await linkMoveOrderReliably(s.run, COMMAND, s.wait)).toBe("linked");
    expect(s.calls).toHaveLength(4);
    expect(s.waits).toEqual([...MOVE_LINK_RETRY_DELAYS_MS]);
  });

  it("الردُّ التالفُ بعدَ قبولٍ محتمَلٍ يُعادُ، والخادمُ يقبلُ الإعادةَ نفسَها", async () => {
    const s = scripted([{ kind: "failed", failure: "malformed" }, DONE]);
    expect(await linkMoveOrderReliably(s.run, COMMAND, s.wait)).toBe("linked");
    expect(s.calls).toEqual([COMMAND, COMMAND]);
  });

  for (const reason of ["INVALID_TRANSITION", "ORDER_NOT_FOUND", "DAY_NOT_FOUND"] as const) {
    it(`الرفضُ النهائيُّ ${reason} يوقفُ فورًا بلا إعادة`, async () => {
      const s = scripted([{ kind: "rejected", reason }, DONE]);
      expect(await linkMoveOrderReliably(s.run, COMMAND, s.wait)).toBe("rejected");
      expect(s.calls).toHaveLength(1);
      expect(s.waits).toEqual([]);
    });
  }

  it("نفادُ الإعادات ⇒ gave_up بعدَ أربعةِ نداءاتٍ بالضبطِ والجسمُ نفسُه", async () => {
    const s = scripted([NET]);
    expect(await linkMoveOrderReliably(s.run, COMMAND, s.wait)).toBe("gave_up");
    expect(s.calls).toHaveLength(MOVE_LINK_RETRY_DELAYS_MS.length + 1);
    expect(s.calls.every((c) => JSON.stringify(c) === JSON.stringify(COMMAND))).toBe(true);
    expect(s.waits).toEqual([...MOVE_LINK_RETRY_DELAYS_MS]);
  });

  it("المهلُ محدودةٌ ومتصاعدةٌ ولا تتجاوزُ نصفَ دقيقةٍ مجتمعة", () => {
    const total = MOVE_LINK_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(30_000);
    for (let i = 1; i < MOVE_LINK_RETRY_DELAYS_MS.length; i += 1) {
      expect(MOVE_LINK_RETRY_DELAYS_MS[i] ?? 0).toBeGreaterThan(
        MOVE_LINK_RETRY_DELAYS_MS[i - 1] ?? 0,
      );
    }
  });

  it("المركِّبُ يربطُ بالدالّةِ ويلتقطُ رفضَ الوعد", () => {
    const root = readFileSync(new URL("../../rider/RiderRoot.tsx", import.meta.url), "utf8");
    expect(root).toContain("m.linkMoveOrderReliably(m.MOBILITY_API.command, {");
    expect(root).toContain(".catch(() => undefined);");
    expect(root).not.toContain('m.MOBILITY_API.command({ command: "day.link_move_order"');
  });
});
