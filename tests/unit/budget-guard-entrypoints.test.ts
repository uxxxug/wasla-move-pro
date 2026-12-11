/**
 * مداخلُ حاجزَي `ECO-002` و`ECO-003` (`main`) تُقاسُ لا تُفترَض.
 *
 * حَكَمُ كلِّ حاجزٍ مُختبَرٌ بسالبةٍ لكلِّ قاعدةٍ في مِلفِّه، أمّا **مَخرَجُه** — ما
 * يطبعُه ورمزُ خروجِه — فلم يكن يُقاسُ إلّا بتشغيلِه في `CI` على مستودَعٍ أخضرَ،
 * فلا يُرى فرعُ الفشلِ أبداً. وحاجزٌ يكتشفُ الخرقَ ثمَّ يخرجُ بصفرٍ بوّابةٌ شكليّةٌ.
 * فهنا يُحقَنُ المَخرَجُ (`GuardIo`) ويُثبَتُ الفرعانِ: الخرقُ يُسرَدُ كاملاً
 * ويخرجُ بواحدٍ ولا يطبعُ سطرَ النجاحِ، والسلامةُ تطبعُ سطرَها ولا تخرج.
 */

import { describe, expect, it } from "bun:test";
import {
  auditRoutingCallBudget,
  type GuardIo,
  main as routingMain,
} from "../../scripts/check-routing-call-budget.ts";
import {
  auditTelegramMessageBudget,
  main as telegramMain,
} from "../../scripts/check-telegram-message-budget.ts";
import {
  describeRoutingViolation,
  JUDGE_RULE_NAMES,
} from "../../scripts/lib/routing-call-budget.ts";

interface Captured {
  readonly io: GuardIo;
  readonly logs: string[];
  readonly errors: string[];
  readonly exits: number[];
}

function capture(): Captured {
  const logs: string[] = [];
  const errors: string[] = [];
  const exits: number[] = [];
  return {
    io: { log: (l) => logs.push(l), error: (l) => errors.push(l), exit: (c) => exits.push(c) },
    logs,
    errors,
    exits,
  };
}

const PROBLEMS = [
  { rule: "guard.self-enforced", problem: "غيرُ موصولٍ" },
  { rule: "guard.budget-sane", problem: "سقفٌ غيرُ صالحٍ" },
] as const;

type Problem = { readonly rule: string; readonly problem: string };

function entrypointSuite(
  name: string,
  main: (problems: readonly never[], io: GuardIo) => void,
  audit: () => readonly Problem[],
): void {
  describe(`${name} — مدخلُ الحاجزِ`, () => {
    it("الخرقُ يُسرَدُ كلُّه بقاعدتِه ويخرجُ بواحدٍ ولا يطبعُ سطرَ النجاح", () => {
      const out = capture();
      main(PROBLEMS as unknown as readonly never[], out.io);
      expect(out.exits).toEqual([1]);
      expect(out.logs).toEqual([]);
      for (const p of PROBLEMS) {
        expect(
          out.errors.some((line) => line.includes(`[${p.rule}]`) && line.includes(p.problem)),
        ).toBe(true);
      }
      expect(out.errors[0]).toStartWith("✗");
    });

    it("المستودَعُ كما هوَ أخضرُ: سطرُ نجاحٍ واحدٌ ولا خروجَ ولا خطأ", () => {
      const problems = audit();
      expect(problems).toEqual([]);
      const out = capture();
      main(problems as readonly never[], out.io);
      expect(out.exits).toEqual([]);
      expect(out.errors).toEqual([]);
      expect(out.logs).toHaveLength(1);
      expect(out.logs[0]).toStartWith("✓");
    });
  });
}

entrypointSuite("ECO-002 · عدُّ نداءاتِ التوجيه", routingMain, auditRoutingCallBudget);
entrypointSuite("ECO-003 · عدُّ رسائلِ تيليجرام", telegramMain, auditTelegramMessageBudget);

describe("ECO-002 — وصفُ المخالفةِ سطراً واحداً", () => {
  it("يحملُ القاعدةَ والتفصيلَ لكلِّ قاعدةِ حكمٍ، سطراً واحداً", () => {
    for (const rule of JUDGE_RULE_NAMES) {
      const line = describeRoutingViolation({ rule, detail: "تفصيلٌ مبذورٌ" });
      expect(line).toBe(`${rule}: تفصيلٌ مبذورٌ`);
      expect(line).not.toContain("\n");
    }
  });
});
