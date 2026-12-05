/**
 * الغرض: مُرمِّزُ QR الداخليُّ لبطاقةِ وصلةَ (WR-62 · ADR 0325) مقابلَ متجهاتِ ISO/IEC 18004:
 *   كلماتُ Reed–Solomon (مثالُ الملحقِ و«HELLO WORLD» 1-Q)، وجدولا الصيغةِ BCH(15,5)
 *   والإصدارِ BCH(18,6)، وسعةُ البايتِ بمستوى M، ثمَّ الحتميّةُ والحدودُ ورفضُ ما فوقَ الإصدار 10.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  byteCapacity,
  chooseVersion,
  dataCodewords,
  encodeQrBytes,
  encodeQrText,
  formatInfoBits,
  penaltyScore,
  QR_MAX_VERSION,
  type QrMatrix,
  versionInfoBits,
} from "../../packages/shared/qr/encoder.ts";
import { reedSolomonRemainder } from "../../packages/shared/qr/reed-solomon.ts";
import { qrPathData, qrViewBoxSize, renderQrSvg } from "../../packages/shared/qr/svg.ts";
import vectors from "../../packages/shared/qr/vectors.json";

const TOKEN = "WQ1.WSL-04HM-ASW9-K.1.q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrT";

function ok(text: string, mask?: number): QrMatrix {
  const r = encodeQrText(text, mask === undefined ? undefined : { mask });
  if (!r.ok) throw new Error(`متوقَّعٌ ترميز: ${r.reason}`);
  return r.matrix;
}

/** يقرأُ بتاتِ الصيغةِ من النسخةِ الأولى حولَ مُحدِّدِ الزاويةِ العُليا اليُسرى. */
function readFormatCopy1(m: QrMatrix): number {
  const at = (row: number, col: number): number => (m.modules[row]?.[col] ? 1 : 0);
  let bits = 0;
  const cells: [number, number][] = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ];
  cells.forEach(([row, col], i) => {
    bits |= at(row, col) << i;
  });
  return bits;
}

describe("Reed–Solomon مقابلَ متجهاتِ ISO", () => {
  for (const vector of vectors.reedSolomon) {
    it(vector.name, () => {
      expect(reedSolomonRemainder(vector.data, vector.ec.length)).toEqual(vector.ec);
    });
  }

  it("يرفضُ كلمةً خارجَ البايت", () => {
    expect(() => reedSolomonRemainder([256], 10)).toThrow(RangeError);
  });
});

describe("معلوماتُ الصيغةِ والإصدار", () => {
  for (const level of ["L", "M", "Q", "H"] as const) {
    it(`جدولُ الصيغةِ ${level} للأقنعةِ الثمانية`, () => {
      const table = vectors.formatInfo[level];
      for (let mask = 0; mask < 8; mask++) {
        expect(formatInfoBits(level, mask).toString(2).padStart(15, "0")).toBe(
          table[mask] as string,
        );
      }
    });
  }

  it("معلوماتُ الإصدارِ 7…10", () => {
    for (const v of [7, 8, 9, 10] as const) {
      expect(versionInfoBits(v).toString(2).padStart(18, "0")).toBe(vectors.versionInfo[`${v}`]);
    }
  });

  it("الصيغةُ المرسومةُ في الرمزِ تطابقُ M والقناعَ المختار", () => {
    for (let mask = 0; mask < 8; mask++) {
      const m = ok(TOKEN, mask);
      expect(readFormatCopy1(m)).toBe(formatInfoBits("M", mask));
    }
  });
});

describe("السعةُ واختيارُ الإصدار", () => {
  it("سعةُ البايتِ بمستوى M تطابقُ جدولَ ISO", () => {
    for (let v = 1; v <= QR_MAX_VERSION; v++) {
      expect(byteCapacity(v)).toBe(
        vectors.byteCapacityM[`${v}` as keyof typeof vectors.byteCapacityM] as number,
      );
    }
  });

  it("الحدُّ الأعلى لكلِّ إصدارٍ يبقى فيه، وبايتٌ زائدٌ ينقلُه للتالي", () => {
    for (let v = 1; v < QR_MAX_VERSION; v++) {
      expect(chooseVersion(byteCapacity(v))).toBe(v);
      expect(chooseVersion(byteCapacity(v) + 1)).toBe(v + 1);
    }
  });

  it("رمزُ WQ1 النموذجيُّ (≈ 65 بايتًا) يقعُ في الإصدار 5-M بحجم 37×37", () => {
    const m = ok(TOKEN);
    expect(new TextEncoder().encode(TOKEN).length).toBe(65);
    expect(m.version).toBe(5);
    expect(m.size).toBe(37);
    expect(m.modules).toHaveLength(37);
    for (const line of m.modules) expect(line).toHaveLength(37);
  });

  it("سعةُ الإصدارِ 10 تُقبَلُ وما فوقَها يُرفَضُ بسببٍ مصنَّفٍ لا برمزٍ مبتور", () => {
    const max = byteCapacity(QR_MAX_VERSION);
    expect(max).toBe(213);
    const fits = encodeQrBytes(new Uint8Array(max).fill(0x41));
    expect(fits.ok && fits.matrix.version).toBe(10);
    expect(encodeQrBytes(new Uint8Array(max + 1).fill(0x41))).toEqual({
      ok: false,
      reason: "TOO_LONG",
    });
    expect(encodeQrText("")).toEqual({ ok: false, reason: "EMPTY" });
  });

  it("كلماتُ البياناتِ: رأسُ وضعِ البايتِ ثمَّ الحشوُ 0xEC/0x11 حتى السعة", () => {
    const cw = dataCodewords(new TextEncoder().encode("A"), 1);
    expect(cw).toHaveLength(16);
    // 0100 · 00000001 · 01000001 · 0000 ⇒ 0x40 0x14 0x10 ثمَّ الحشو.
    expect(cw.slice(0, 3)).toEqual([0x40, 0x14, 0x10]);
    expect(cw.slice(3, 7)).toEqual([0xec, 0x11, 0xec, 0x11]);
  });
});

describe("البنيةُ والحتميّة", () => {
  it("أنماطُ المُحدِّدِ الثلاثةُ والتوقيتُ والوحدةُ الداكنةُ في مواضعِها", () => {
    const m = ok(TOKEN);
    const at = (row: number, col: number): boolean => m.modules[row]?.[col] === true;
    for (const [r0, c0] of [
      [0, 0],
      [0, m.size - 7],
      [m.size - 7, 0],
    ] as const) {
      for (let i = 0; i < 7; i++) {
        expect(at(r0, c0 + i)).toBe(true);
        expect(at(r0 + 6, c0 + i)).toBe(true);
      }
      expect(at(r0 + 3, c0 + 3)).toBe(true);
      expect(at(r0 + 1, c0 + 1)).toBe(false);
    }
    for (let i = 8; i < m.size - 8; i++) {
      expect(at(6, i)).toBe(i % 2 === 0);
      expect(at(i, 6)).toBe(i % 2 === 0);
    }
    expect(at(4 * m.version + 9, 8)).toBe(true);
  });

  it("المدخلُ نفسُه ⇒ المصفوفةُ والقناعُ ونصُّ SVG أنفسُها", () => {
    const a = ok(TOKEN);
    const b = ok(TOKEN);
    expect(b).toEqual(a);
    expect(renderQrSvg(b)).toBe(renderQrSvg(a));
  });

  it("القناعُ المختارُ صاحبُ أدنى عقوبةٍ بين الثمانية (والتعادلُ للأصغر)", () => {
    const chosen = ok(TOKEN);
    const scores = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) => penaltyScore(ok(TOKEN, mask).modules));
    const min = Math.min(...scores);
    expect(chosen.mask).toBe(scores.indexOf(min));
  });

  it("رمزانِ مختلفانِ بإصدارِ تدويرٍ مختلفٍ ⇒ مصفوفتانِ مختلفتان", () => {
    expect(ok(TOKEN.replace(".1.", ".2.")).modules).not.toEqual(ok(TOKEN).modules);
  });

  it("الإصدارُ 7 فأعلى يحملُ معلوماتِ الإصدارِ في الكتلتَين", () => {
    const m = ok("x".repeat(byteCapacity(7)));
    expect(m.version).toBe(7);
    const bits = versionInfoBits(7);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = m.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      expect(m.modules[b]?.[a]).toBe(dark);
      expect(m.modules[a]?.[b]).toBe(dark);
    }
  });
});

describe("إخراجُ SVG", () => {
  it("منطقةٌ هادئةٌ من 4 وحداتٍ ولوحٌ أبيضُ ووحداتٌ بلونِ الرمزِ ولا مصدرَ خارجيّ", () => {
    const m = ok(TOKEN);
    const svg = renderQrSvg(m, { label: 'بطاقة "وصلة" <x>' });
    expect(qrViewBoxSize(m)).toBe(45);
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45"');
    expect(svg).toContain('fill="#FFFFFF"');
    expect(svg).toContain('fill="#10211B"');
    expect(svg).toContain('aria-label="بطاقة &quot;وصلة&quot; &lt;x&gt;"');
    expect(svg).not.toMatch(/<script|href=|url\(/i);
  });

  it("المسارُ يغطّي كلَّ وحدةٍ داكنةٍ بلا زيادةٍ داخلَ المنطقةِ الهادئة", () => {
    const m = ok(TOKEN);
    const path = qrPathData(m);
    let covered = 0;
    for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      expect(x).toBeGreaterThanOrEqual(4);
      expect(y).toBeGreaterThanOrEqual(4);
      covered += Number(match[3]);
    }
    const dark = m.modules.flat().filter(Boolean).length;
    expect(covered).toBe(dark);
  });
});
