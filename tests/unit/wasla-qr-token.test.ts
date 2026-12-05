/**
 * الغرض: رمزُ QR الموقَّعُ لمعرّفِ وصلةَ وسرُّ توقيعِه (WR-60 · ADR 0322): الحمولةُ بلا
 *   معرّفٍ داخليٍّ، والتوقيعُ HMAC-SHA256 بمقارنةٍ ثابتةِ الزمن، والتدويرُ يُبطِلُ القديمَ،
 *   والسرُّ **fail-closed**: الغائبُ والفارغُ والقصيرُ والضعيفُ والنائبُ رفضٌ بسببٍ مصنَّفٍ
 *   ولا تظهرُ القيمةُ في نصٍّ ولا JSON ولا `inspect`.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { inspect } from "node:util";
import { parseWaslaQrToken } from "../../packages/domain/identity/qr-token.ts";
import {
  signWaslaQrToken,
  verifyWaslaQrToken,
} from "../../packages/infrastructure/identity/wasla-qr-token.ts";
import {
  judgeWaslaQrSecret,
  readWaslaQrSigningSecret,
  type WaslaQrSigningSecret,
} from "../../packages/shared/config/wasla-qr-secret.ts";

/** مُصنَّعٌ للاختبار: 48 محرفًا متنوّعًا (ما يُخرجُه `openssl rand -base64 36`). */
const STRONG = "q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrTzBvGh";
const OTHER = "Zr8Kp2Wq5Xv9Lm3Nt7Bc1Hd6Fg4Js0YaUeQiRoTwPyMxSnCb";
const CODE = "WSL-04HM-ASW9-K";

function secretOf(raw: string): WaslaQrSigningSecret {
  const r = judgeWaslaQrSecret(raw);
  if (!r.ok) throw new Error(`متوقَّع قبول: ${r.error}`);
  return r.value;
}

describe("سرُّ توقيعِ QR: fail-closed", () => {
  it("الغائبُ `QR_SECRET_MISSING`", () => {
    expect(readWaslaQrSigningSecret({})).toEqual({ ok: false, error: "QR_SECRET_MISSING" });
  });

  it("الفارغُ والمسافاتُ وحدَها `QR_SECRET_EMPTY`", () => {
    for (const raw of ["", "   ", "\n\t "]) {
      expect(judgeWaslaQrSecret(raw)).toEqual({ ok: false, error: "QR_SECRET_EMPTY" });
    }
  });

  it("الأقصرُ من 32 بايتًا `QR_SECRET_TOO_SHORT`", () => {
    expect(judgeWaslaQrSecret(STRONG.slice(0, 31))).toEqual({
      ok: false,
      error: "QR_SECRET_TOO_SHORT",
    });
  });

  it("المكرَّرُ وقليلُ التنوّعِ `QR_SECRET_LOW_ENTROPY`", () => {
    for (const raw of ["a".repeat(64), "ab".repeat(32), "0123456789a".repeat(4)]) {
      expect(judgeWaslaQrSecret(raw)).toEqual({ ok: false, error: "QR_SECRET_LOW_ENTROPY" });
    }
  });

  it("النائبُ المنسوخُ من مثالٍ `QR_SECRET_PLACEHOLDER`", () => {
    for (const raw of [
      "changeme-changeme-changeme-changeme",
      "replace-with-a-real-value-0123456789",
      "my-super-SECRET-value-for-qr-0123456789",
    ]) {
      expect(judgeWaslaQrSecret(raw)).toEqual({ ok: false, error: "QR_SECRET_PLACEHOLDER" });
    }
  });

  it("القويُّ يُقبَلُ من البيئةِ بالاسمِ المُعلَن", () => {
    const r = readWaslaQrSigningSecret({ WASLA_QR_SIGNING_SECRET: STRONG });
    expect(r.ok).toBe(true);
  });

  it("القيمةُ لا تظهرُ في نصٍّ ولا JSON ولا inspect، ولا في سببِ الرفض", () => {
    const s = secretOf(STRONG);
    expect(String(s)).toBe("[redacted]");
    expect(`${s}`).not.toContain(STRONG);
    expect(JSON.stringify({ s })).not.toContain(STRONG);
    expect(inspect(s)).not.toContain(STRONG);
    expect(inspect({ s }, { depth: 5 })).not.toContain(STRONG);
    const rejected = judgeWaslaQrSecret(STRONG.slice(0, 20));
    expect(JSON.stringify(rejected)).not.toContain(STRONG.slice(0, 20));
  });
});

describe("رمزُ QR: التوقيعُ والتحقّق", () => {
  const secret = secretOf(STRONG);

  it("الصيغةُ `WQ1.<code>.<version>.<sig>` والحمولةُ بلا معرّفٍ داخليّ", () => {
    const token = signWaslaQrToken(secret, { waslaCode: CODE, version: 1 });
    expect(token).toMatch(/^WQ1\.WSL-04HM-ASW9-K\.1\.[A-Za-z0-9_-]{43}$/);
    const parsed = parseWaslaQrToken(token);
    expect(parsed.ok && Object.keys(parsed.value).sort()).toEqual([
      "signature",
      "signingInput",
      "version",
      "waslaCode",
    ]);
  });

  it("الرمزُ الصحيحُ بالإصدارِ الحاليِّ يُقبَل", () => {
    const token = signWaslaQrToken(secret, { waslaCode: CODE, version: 3 });
    expect(verifyWaslaQrToken(secret, token, () => 3)).toEqual({
      ok: true,
      value: { waslaCode: CODE, version: 3 },
    });
  });

  it("التدويرُ يُبطِلُ القديم: إصدارٌ أقدمُ `QR_STALE_VERSION`", () => {
    const token = signWaslaQrToken(secret, { waslaCode: CODE, version: 1 });
    expect(verifyWaslaQrToken(secret, token, () => 2)).toEqual({
      ok: false,
      error: "QR_STALE_VERSION",
    });
  });

  it("معرّفٌ لا صفَّ له (حسابٌ ممحوٌّ) `QR_STALE_VERSION`", () => {
    const token = signWaslaQrToken(secret, { waslaCode: CODE, version: 1 });
    expect(verifyWaslaQrToken(secret, token, () => null).ok).toBe(false);
  });

  it("سرٌّ آخرُ أو حمولةٌ معدَّلةٌ `QR_BAD_SIGNATURE`", () => {
    const token = signWaslaQrToken(secret, { waslaCode: CODE, version: 1 });
    expect(verifyWaslaQrToken(secretOf(OTHER), token, () => 1)).toEqual({
      ok: false,
      error: "QR_BAD_SIGNATURE",
    });
    const forged = token.replace(".1.", ".2.");
    expect(verifyWaslaQrToken(secret, forged, () => 2)).toEqual({
      ok: false,
      error: "QR_BAD_SIGNATURE",
    });
  });

  it("البنيةُ المشوَّهةُ تُرفَضُ قبلَ أيِّ حسابٍ تشفيريّ", () => {
    expect(parseWaslaQrToken("")).toEqual({ ok: false, error: "QR_MALFORMED" });
    expect(parseWaslaQrToken("WQ2.WSL-04HM-ASW9-K.1.x")).toEqual({
      ok: false,
      error: "QR_UNKNOWN_TAG",
    });
    expect(parseWaslaQrToken(`WQ1.WSL-04HM-ASW9-A.1.${"a".repeat(43)}`)).toEqual({
      ok: false,
      error: "QR_BAD_CODE",
    });
    expect(parseWaslaQrToken(`WQ1.${CODE}.0.${"a".repeat(43)}`)).toEqual({
      ok: false,
      error: "QR_BAD_VERSION",
    });
    expect(parseWaslaQrToken(`WQ1.${CODE}.1.short`)).toEqual({
      ok: false,
      error: "QR_BAD_SIGNATURE",
    });
  });
});
