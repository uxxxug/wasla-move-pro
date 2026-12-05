/**
 * الغرض: إخراجٌ حتميٌّ لمصفوفةِ QR — مسارُ SVG واحدٌ ونصُّ `<svg>` كامل بمنطقةٍ هادئةٍ
 *   من 4 وحداتٍ افتراضيًّا — WR-62 (ADR 0325).
 * الحالة: منفّذ فعلياً — 2026-11-30.
 * ينتمي إلى: packages/shared/qr
 * يُستخدم من: apps/miniapp/src/surfaces/shared/network/MyWaslaCard.tsx
 *
 * الواجهةُ تُرسمُ بعناصرِ React من `qrPathData` لا بحقنِ HTML؛ و`renderQrSvg` للاختبارِ
 * والدليلِ البصريّ. اللونانِ من `tokens.json` (`qrPlate` #FFFFFF · `qrModule` #10211B).
 */

import type { QrMatrix } from "./encoder.ts";

export const QR_QUIET_ZONE_MODULES = 4;
export const QR_PLATE_COLOR = "#FFFFFF";
export const QR_MODULE_COLOR = "#10211B";

/** عرضُ الرمزِ الكاملُ بالوحداتِ مع المنطقةِ الهادئة. */
export function qrViewBoxSize(matrix: QrMatrix, quietZone: number = QR_QUIET_ZONE_MODULES): number {
  return matrix.size + quietZone * 2;
}

/** مسارُ SVG تجتمعُ فيه الوحداتُ الداكنةُ المتجاورةُ أفقيًّا في مستطيلٍ واحد. */
export function qrPathData(matrix: QrMatrix, quietZone: number = QR_QUIET_ZONE_MODULES): string {
  const parts: string[] = [];
  matrix.modules.forEach((line, row) => {
    let col = 0;
    while (col < matrix.size) {
      if (!line[col]) {
        col++;
        continue;
      }
      const start = col;
      while (col < matrix.size && line[col]) col++;
      parts.push(`M${start + quietZone} ${row + quietZone}h${col - start}v1h-${col - start}z`);
    }
  });
  return parts.join("");
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** نصُّ `<svg>` حتميٌّ: المدخلُ نفسُه ⇒ النصُّ نفسُه بايتًا ببايت. */
export function renderQrSvg(
  matrix: QrMatrix,
  options?: { readonly label?: string; readonly quietZone?: number },
): string {
  const quietZone = options?.quietZone ?? QR_QUIET_ZONE_MODULES;
  const box = qrViewBoxSize(matrix, quietZone);
  const label = escapeAttribute(options?.label ?? "QR");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges" role="img" aria-label="${label}">` +
    `<rect width="${box}" height="${box}" fill="${QR_PLATE_COLOR}"/>` +
    `<path d="${qrPathData(matrix, quietZone)}" fill="${QR_MODULE_COLOR}"/>` +
    `</svg>`
  );
}
