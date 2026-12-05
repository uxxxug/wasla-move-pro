/**
 * الغرض: مُرمِّزُ QR داخليٌّ خالصٌ لبطاقةِ وصلةَ — وضعُ البايتِ، مستوى التصحيحِ M،
 *   الإصدارات 1…10، والأقنعةُ الثمانيةُ بعقوباتِ N1–N4 (ISO/IEC 18004) — WR-62 (ADR 0325).
 * الحالة: منفّذ فعلياً — 2026-11-30.
 * ينتمي إلى: packages/shared/qr
 * يُستخدم من: packages/shared/qr/svg.ts، apps/miniapp/src/surfaces/shared/network/MyWaslaCard.tsx
 *
 * لماذا لا مكتبة: الرمزُ الموقَّعُ (`WQ1.…`, ≈ 65 بايتًا ⇒ الإصدار 5-M، 37×37) لا يحتاجُ إلا
 * جزءًا صغيرًا من المواصفة، ومكتبةٌ خارجيّةٌ تُضيفُ اعتمادًا يُراجَعُ وحجمًا للحزمةِ المؤجَّلة.
 * والحتميّةُ شرطٌ: المدخلُ نفسُه ⇒ المصفوفةُ نفسُها بايتًا ببايت (اختبارٌ في `qr.test.ts`).
 * وما يتجاوزُ سعةَ الإصدارِ 10 يُرفَضُ بنتيجةٍ مصنَّفةٍ لا برمزٍ مبتور.
 */

import { reedSolomonRemainder } from "./reed-solomon.ts";

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 10;

/** بنيةُ الكتلِ لمستوى M (ISO/IEC 18004 الجدول 9): [كلماتُ تصحيحٍ لكلِّ كتلة، [[عددُ الكتل، بياناتُ الكتلة]…]]. */
const BLOCKS_M: Readonly<
  Record<number, readonly [number, readonly (readonly [number, number])[]]>
> = {
  1: [10, [[1, 16]]],
  2: [16, [[1, 28]]],
  3: [26, [[1, 44]]],
  4: [18, [[2, 32]]],
  5: [24, [[2, 43]]],
  6: [16, [[4, 27]]],
  7: [18, [[4, 31]]],
  8: [
    22,
    [
      [2, 38],
      [2, 39],
    ],
  ],
  9: [
    22,
    [
      [3, 36],
      [2, 37],
    ],
  ],
  10: [
    26,
    [
      [4, 43],
      [1, 44],
    ],
  ],
};

/** مراكزُ أنماطِ المحاذاةِ (ISO/IEC 18004 الملحق E). */
const ALIGNMENT_CENTERS: Readonly<Record<number, readonly number[]>> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

/** بتّا مستوى التصحيحِ في معلوماتِ الصيغة: L=01 · M=00 · Q=11 · H=10. */
export const EC_LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 } as const;
export type EcLevel = keyof typeof EC_LEVEL_BITS;

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  readonly mask: number;
  /** `modules[row][col]`: `true` = وحدةٌ داكنة. */
  readonly modules: readonly (readonly boolean[])[];
}

export type QrEncodeResult =
  | { readonly ok: true; readonly matrix: QrMatrix }
  | { readonly ok: false; readonly reason: "TOO_LONG" | "EMPTY" };

export function dataCodewordCount(version: number): number {
  const entry = BLOCKS_M[version];
  if (entry === undefined) throw new RangeError(`إصدارٌ خارجَ 1…10: ${version}`);
  return entry[1].reduce((sum, [count, length]) => sum + count * length, 0);
}

function characterCountBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

/** أقصى بايتاتٍ يحملُها إصدارٌ بمستوى M في وضعِ البايت. */
export function byteCapacity(version: number): number {
  return Math.floor((dataCodewordCount(version) * 8 - 4 - characterCountBits(version)) / 8);
}

/** أصغرُ إصدارٍ يسعُ `length` بايتًا، أو `null` إن تجاوزَ الإصدارَ 10. */
export function chooseVersion(length: number): number | null {
  for (let v = QR_MIN_VERSION; v <= QR_MAX_VERSION; v++) {
    if (length <= byteCapacity(v)) return v;
  }
  return null;
}

/** معلوماتُ الصيغةِ: BCH(15,5) بالمولِّد 0x537 ثمَّ XOR بقناعِ 0x5412. */
export function formatInfoBits(level: EcLevel, mask: number): number {
  const data = (EC_LEVEL_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
}

/** معلوماتُ الإصدارِ (7 فأعلى): BCH(18,6) بالمولِّد 0x1F25. */
export function versionInfoBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | (rem & 0xfff);
}

/** كلماتُ البياناتِ (قبلَ التصحيح): 0100 · العدد · البايتات · فاصل · حشوٌ بـ 0xEC/0x11. */
export function dataCodewords(bytes: Uint8Array, version: number): number[] {
  const capacityBits = dataCodewordCount(version) * 8;
  const bits: number[] = [];
  const push = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, characterCountBits(version));
  for (const byte of bytes) push(byte, 8);
  if (bits.length > capacityBits) throw new RangeError("البياناتُ تتجاوزُ سعةَ الإصدار");
  push(0, Math.min(4, capacityBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | (bits[i + j] as number);
    codewords.push(byte);
  }
  for (let pad = 0xec; codewords.length < capacityBits / 8; pad ^= 0xec ^ 0x11) codewords.push(pad);
  return codewords;
}

/** تقسيمُ الكتلِ وحسابُ التصحيحِ ثمَّ التشبيكُ عمودًا عمودًا (ISO/IEC 18004 §7.6). */
export function interleavedCodewords(data: readonly number[], version: number): number[] {
  const entry = BLOCKS_M[version];
  if (entry === undefined) throw new RangeError(`إصدارٌ خارجَ 1…10: ${version}`);
  const [ecLength, groups] = entry;
  const blocks: number[][] = [];
  let offset = 0;
  for (const [count, length] of groups) {
    for (let b = 0; b < count; b++) {
      blocks.push(data.slice(offset, offset + length));
      offset += length;
    }
  }
  const ecBlocks = blocks.map((block) => reedSolomonRemainder(block, ecLength));
  const result: number[] = [];
  const longest = Math.max(...blocks.map((block) => block.length));
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.length) result.push(block[i] as number);
  }
  for (let i = 0; i < ecLength; i++) {
    for (const ec of ecBlocks) result.push(ec[i] as number);
  }
  return result;
}

function maskApplies(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      throw new RangeError(`قناعٌ خارجَ 0…7: ${mask}`);
  }
}

class Grid {
  readonly size: number;
  readonly modules: boolean[][];
  readonly reserved: boolean[][];

  constructor(version: number) {
    this.size = 17 + 4 * version;
    this.modules = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.reserved = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
  }

  setFunction(row: number, col: number, dark: boolean): void {
    (this.modules[row] as boolean[])[col] = dark;
    (this.reserved[row] as boolean[])[col] = true;
  }

  isReserved(row: number, col: number): boolean {
    return (this.reserved[row] as boolean[])[col] as boolean;
  }

  clone(): boolean[][] {
    return this.modules.map((line) => line.slice());
  }
}

function drawFinder(grid: Grid, centerRow: number, centerCol: number): void {
  for (let dr = -4; dr <= 4; dr++) {
    for (let dc = -4; dc <= 4; dc++) {
      const row = centerRow + dr;
      const col = centerCol + dc;
      if (row < 0 || row >= grid.size || col < 0 || col >= grid.size) continue;
      const distance = Math.max(Math.abs(dr), Math.abs(dc));
      grid.setFunction(row, col, distance !== 2 && distance !== 4);
    }
  }
}

function drawAlignment(grid: Grid, centerRow: number, centerCol: number): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      grid.setFunction(centerRow + dr, centerCol + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  }
}

function drawFormat(grid: Grid, bits: number): void {
  const bit = (i: number): boolean => ((bits >>> i) & 1) !== 0;
  const size = grid.size;
  for (let i = 0; i <= 5; i++) grid.setFunction(i, 8, bit(i));
  grid.setFunction(7, 8, bit(6));
  grid.setFunction(8, 8, bit(7));
  grid.setFunction(8, 7, bit(8));
  for (let i = 9; i < 15; i++) grid.setFunction(8, 14 - i, bit(i));
  for (let i = 0; i < 8; i++) grid.setFunction(8, size - 1 - i, bit(i));
  for (let i = 8; i < 15; i++) grid.setFunction(size - 15 + i, 8, bit(i));
  grid.setFunction(size - 8, 8, true);
}

function drawVersion(grid: Grid, version: number): void {
  if (version < 7) return;
  const bits = versionInfoBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    grid.setFunction(b, a, dark);
    grid.setFunction(a, b, dark);
  }
}

function drawFunctionPatterns(grid: Grid, version: number): void {
  const size = grid.size;
  for (let i = 0; i < size; i++) {
    grid.setFunction(6, i, i % 2 === 0);
    grid.setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(grid, 3, 3);
  drawFinder(grid, 3, size - 4);
  drawFinder(grid, size - 4, 3);
  const centers = ALIGNMENT_CENTERS[version] as readonly number[];
  const last = centers.length - 1;
  centers.forEach((row, i) => {
    centers.forEach((col, j) => {
      const overlapsFinder =
        (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!overlapsFinder) drawAlignment(grid, row, col);
    });
  });
  // حجزُ مواضعِ الصيغةِ بقيمةٍ مؤقّتةٍ تُكتَبُ لاحقًا مع القناع.
  drawFormat(grid, 0);
  drawVersion(grid, version);
}

function placeCodewords(grid: Grid, codewords: readonly number[]): void {
  const size = grid.size;
  let index = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const row = upward ? size - 1 - vert : vert;
        if (grid.isReserved(row, col) || index >= totalBits) continue;
        const byte = codewords[index >>> 3] as number;
        (grid.modules[row] as boolean[])[col] = ((byte >>> (7 - (index & 7))) & 1) !== 0;
        index++;
      }
    }
  }
}

/** عقوبةُ مصفوفةٍ مُقنَّعةٍ بقواعدِ N1–N4 (ISO/IEC 18004 §7.8.3). */
export function penaltyScore(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  const at = (row: number, col: number): boolean =>
    (modules[row] as readonly boolean[])[col] as boolean;
  let score = 0;

  // N1: تتابعُ خمسِ وحداتٍ متماثلةٍ فأكثرَ صفًّا أو عمودًا: 3 + (الطول − 5).
  for (let line = 0; line < size; line++) {
    for (const horizontal of [true, false]) {
      let runColor = horizontal ? at(line, 0) : at(0, line);
      let runLength = 1;
      for (let k = 1; k < size; k++) {
        const color = horizontal ? at(line, k) : at(k, line);
        if (color === runColor) {
          runLength++;
        } else {
          if (runLength >= 5) score += 3 + (runLength - 5);
          runColor = color;
          runLength = 1;
        }
      }
      if (runLength >= 5) score += 3 + (runLength - 5);
    }
  }

  // N2: كلُّ كتلةٍ 2×2 متماثلةٍ: 3.
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const color = at(row, col);
      if (
        color === at(row, col + 1) &&
        color === at(row + 1, col) &&
        color === at(row + 1, col + 1)
      ) {
        score += 3;
      }
    }
  }

  // N3: نمطُ 1:1:3:1:1 بأربعِ وحداتٍ فاتحةٍ قبلَه أو بعدَه داخلَ الرمز: 40.
  const patternA = [true, false, true, true, true, false, true, false, false, false, false];
  const patternB = [false, false, false, false, true, false, true, true, true, false, true];
  for (let line = 0; line < size; line++) {
    for (let start = 0; start + 11 <= size; start++) {
      for (const horizontal of [true, false]) {
        let matchA = true;
        let matchB = true;
        for (let k = 0; k < 11; k++) {
          const color = horizontal ? at(line, start + k) : at(start + k, line);
          if (color !== patternA[k]) matchA = false;
          if (color !== patternB[k]) matchB = false;
          if (!matchA && !matchB) break;
        }
        if (matchA) score += 40;
        if (matchB) score += 40;
      }
    }
  }

  // N4: انحرافُ نسبةِ الداكنِ عن 50٪ بخطواتِ 5٪: 10 لكلِّ خطوة.
  let dark = 0;
  for (const line of modules) for (const module of line) if (module) dark++;
  const total = size * size;
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;

  return score;
}

/** بناءُ المصفوفةِ بقناعٍ مُعيَّنٍ (للاختبارِ والمتجهات) أو بأفضلِ قناعٍ حتميًّا. */
export function encodeQrBytes(
  bytes: Uint8Array,
  options?: { readonly mask?: number },
): QrEncodeResult {
  if (bytes.length === 0) return { ok: false, reason: "EMPTY" };
  const version = chooseVersion(bytes.length);
  if (version === null) return { ok: false, reason: "TOO_LONG" };

  const grid = new Grid(version);
  drawFunctionPatterns(grid, version);
  placeCodewords(grid, interleavedCodewords(dataCodewords(bytes, version), version));
  const unmasked = grid.clone();

  const build = (mask: number): boolean[][] => {
    const modules = unmasked.map((line) => line.slice());
    for (let row = 0; row < grid.size; row++) {
      for (let col = 0; col < grid.size; col++) {
        if (!grid.isReserved(row, col) && maskApplies(mask, row, col)) {
          (modules[row] as boolean[])[col] = !(modules[row] as boolean[])[col];
        }
      }
    }
    grid.modules.splice(0, grid.size, ...modules);
    drawFormat(grid, formatInfoBits("M", mask));
    return grid.clone();
  };

  if (options?.mask !== undefined) {
    if (!Number.isInteger(options.mask) || options.mask < 0 || options.mask > 7) {
      throw new RangeError(`قناعٌ خارجَ 0…7: ${options.mask}`);
    }
    return {
      ok: true,
      matrix: { version, size: grid.size, mask: options.mask, modules: build(options.mask) },
    };
  }

  let best: { mask: number; modules: boolean[][]; score: number } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    const modules = build(mask);
    const score = penaltyScore(modules);
    if (best === null || score < best.score) best = { mask, modules, score };
  }
  const chosen = best as { mask: number; modules: boolean[][] };
  return {
    ok: true,
    matrix: { version, size: grid.size, mask: chosen.mask, modules: chosen.modules },
  };
}

/** ترميزُ نصٍّ بترميزِ UTF-8 في وضعِ البايت. */
export function encodeQrText(text: string, options?: { readonly mask?: number }): QrEncodeResult {
  return encodeQrBytes(new TextEncoder().encode(text), options);
}
