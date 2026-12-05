/**
 * الغرض: عقدُ معرّفِ وصلةَ (WR-60 · ADR 0322) — الترميزُ وحرفُ التحقّقِ والتطبيعُ في
 *   `packages/domain/identity/wasla-code.ts` **يطابقُ المتّجهاتِ المشتركةَ**، ونصُّ الهجرةِ
 *   يحملُ الأبجديّةَ نفسَها وقيدَ الصيغةِ نفسَه وعشوائيّةً تشفيريّةً وإعادةَ محاولةٍ محدودة.
 *   ومطابقةُ دوالِّ SQL للمتّجهاتِ نفسِها على قاعدةٍ حقيقيّةٍ في
 *   `tests/integration/wasla-identities.test.ts`.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  isCanonicalWaslaCode,
  parseWaslaCode,
  WASLA_CODE_ALPHABET,
  WASLA_CODE_PATTERN,
  waslaCheckCharacter,
  waslaCodeFromBytes,
} from "../../packages/domain/identity/wasla-code.ts";
import vectors from "../../packages/domain/identity/wasla-code.vectors.json";

const MIGRATION = readFileSync(
  "supabase/migrations/20261129120000_wr_60_wasla_identities.sql",
  "utf8",
);

function bytesOf(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

describe("معرّفُ وصلة: الأبجديّةُ والعقد", () => {
  it("الأبجديّةُ Crockford Base32 بلا I ولا L ولا O ولا U، 32 محرفًا فريدًا", () => {
    expect<string>(WASLA_CODE_ALPHABET).toBe(vectors.alphabet);
    expect(new Set(WASLA_CODE_ALPHABET).size).toBe(32);
    expect(WASLA_CODE_ALPHABET).not.toMatch(/[ILOU]/);
  });

  it("الهجرةُ تحملُ الأبجديّةَ نفسَها حرفًا", () => {
    expect(MIGRATION).toContain(`select '${vectors.alphabet}'::text`);
  });

  it("قيدُ الصيغةِ في الجدولِ هوَ نمطُ النطاقِ نفسُه", () => {
    const source = WASLA_CODE_PATTERN.source;
    expect(MIGRATION).toContain(`check (wasla_code ~ '${source}')`);
  });

  it("التوليدُ من `gen_random_bytes(5)` (40 بتًّا) — لا `random()` ولا `md5`", () => {
    expect(MIGRATION).toContain("wasla_code_from_bytes(gen_random_bytes(5))");
    expect(MIGRATION).not.toMatch(/\brandom\(\)|md5\(|uuid_generate/);
  });

  it("إعادةُ المحاولةِ محدودةٌ بثمانٍ على `unique_violation` ثمَّ خطأٌ صريح", () => {
    expect(MIGRATION).toContain("v_max_attempts constant integer := 8;");
    expect(MIGRATION).toContain("exception when unique_violation then");
    expect(MIGRATION).toContain("if v_attempt >= v_max_attempts then");
    expect(MIGRATION).toContain("'WASLA_CODE_EXHAUSTED'");
  });
});

describe("معرّفُ وصلة: المتّجهاتُ المشتركة", () => {
  it("حرفُ التحقّقِ (Luhn mod 32)", () => {
    for (const v of vectors.check_char) {
      expect(waslaCheckCharacter(v.payload)).toBe(v.check);
    }
  });

  it("الترميزُ من البايتات يطابقُ كلَّ متّجه", () => {
    expect(vectors.encode.length).toBeGreaterThanOrEqual(30);
    for (const v of vectors.encode) {
      expect(waslaCodeFromBytes(bytesOf(v.bytes_hex))).toBe(v.code);
      expect(isCanonicalWaslaCode(v.code)).toBe(true);
    }
  });

  it("التطبيعُ يقبلُ الصيغَ البشريّةَ ويُعيدُ القانونيّة", () => {
    for (const v of vectors.parse_ok) {
      const r = parseWaslaCode(v.input);
      expect(r.ok && r.value).toBe(v.canonical);
    }
  });

  it("الرفضُ بسببٍ مصنَّف", () => {
    for (const v of vectors.parse_reject) {
      const r = parseWaslaCode(v.input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.reason).toBe(v.reason as typeof r.error.reason);
    }
  });
});

describe("معرّفُ وصلة: قوّةُ حرفِ التحقّق", () => {
  const sample = vectors.encode.map((v) => v.code);

  it("كلُّ خطأِ حرفٍ واحدٍ في الحمولةِ يُكشَف", () => {
    for (const code of sample) {
      const payload = code.replace(/^WSL-/, "").replace(/-/g, "").slice(0, 8);
      const check = code.at(-1) as string;
      for (let i = 0; i < 8; i += 1) {
        for (const ch of WASLA_CODE_ALPHABET) {
          if (ch === payload[i]) continue;
          const mutated = payload.slice(0, i) + ch + payload.slice(i + 1);
          expect(waslaCheckCharacter(mutated) === check).toBe(false);
        }
      }
    }
  });

  it("تبديلُ حرفَينِ متجاورَينِ مختلفَينِ يُكشَفُ في العيّنة", () => {
    let detected = 0;
    let total = 0;
    for (const code of sample) {
      const payload = code.replace(/^WSL-/, "").replace(/-/g, "").slice(0, 8);
      const check = code.at(-1) as string;
      for (let i = 0; i < 7; i += 1) {
        if (payload[i] === payload[i + 1]) continue;
        const swapped =
          payload.slice(0, i) +
          (payload[i + 1] as string) +
          (payload[i] as string) +
          payload.slice(i + 2);
        total += 1;
        if (waslaCheckCharacter(swapped) !== check) detected += 1;
      }
    }
    // Luhn mod N يفوتُه تبديلُ زوجٍ واحدٍ فقط (0 و N-1 ⇒ `0`↔`Z`)؛ فالكشفُ شبهُ تامّ.
    expect(detected / total).toBeGreaterThan(0.95);
  });
});
