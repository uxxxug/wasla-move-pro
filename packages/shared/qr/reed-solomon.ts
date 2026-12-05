/**
 * الغرض: تصحيحُ أخطاءِ Reed–Solomon لرموزِ QR فوقَ الحقلِ GF(2⁸) بكثيرِ الحدودِ
 *   الأوّليِّ 0x11D (ISO/IEC 18004 §7.5.2) — WR-62 (ADR 0325).
 * الحالة: منفّذ فعلياً — 2026-11-30.
 * ينتمي إلى: packages/shared/qr
 * يُستخدم من: packages/shared/qr/encoder.ts
 *
 * خالصٌ بلا حالةٍ خارجيّةٍ ولا مكتبة: جدولا الأسِّ واللوغاريتمِ يُبنَيانِ مرّةً عندَ التحميل.
 * ومتجهاتُ الاختبارِ في `vectors.json` (مثالُ ملحقِ ISO و«HELLO WORLD» 1-Q).
 */

const FIELD_POLYNOMIAL = 0x11d;

const EXP: number[] = new Array<number>(512).fill(0);
const LOG: number[] = new Array<number>(256).fill(0);
{
  let value = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = value;
    LOG[value] = i;
    value <<= 1;
    if (value & 0x100) value ^= FIELD_POLYNOMIAL;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] as number;
}

/** ضربٌ في GF(2⁸). */
export function gfMultiply(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a] as number) + (LOG[b] as number)] as number;
}

/**
 * كثيرُ الحدودِ المولِّدُ من الدرجةِ `degree`: ∏ (x − αⁱ) لـ i = 0…degree−1،
 * معاملاتُه من الأعلى إلى الأدنى بلا المعاملِ القائدِ (وهو 1 دائمًا).
 */
export function generatorPolynomial(degree: number): number[] {
  if (!Number.isInteger(degree) || degree < 1 || degree > 254) {
    throw new RangeError(`درجةُ المولِّدِ خارجَ المدى: ${degree}`);
  }
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = EXP[i] as number;
    for (let j = 0; j < poly.length; j++) {
      const coefficient = poly[j] as number;
      next[j] = (next[j] as number) ^ coefficient;
      next[j + 1] = (next[j + 1] as number) ^ gfMultiply(coefficient, root);
    }
    poly = next;
  }
  return poly.slice(1);
}

/** كلماتُ التصحيحِ لكتلةِ بياناتٍ واحدة: باقي قسمةِ data·x^n على المولِّد. */
export function reedSolomonRemainder(data: readonly number[], ecLength: number): number[] {
  const generator = generatorPolynomial(ecLength);
  const remainder = new Array<number>(ecLength).fill(0);
  for (const byte of data) {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new RangeError(`كلمةُ بياناتٍ خارجَ البايت: ${byte}`);
    }
    const factor = byte ^ (remainder.shift() as number);
    remainder.push(0);
    for (let i = 0; i < ecLength; i++) {
      remainder[i] = (remainder[i] as number) ^ gfMultiply(generator[i] as number, factor);
    }
  }
  return remainder;
}
