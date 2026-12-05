/**
 * الغرض: توقيعُ رمزِ QR لمعرّفِ وصلةَ والتحقّقُ منه بـHMAC-SHA256 ومقارنةٍ ثابتةِ
 *   الزمن. الصيغةُ في `domain/identity/qr-token.ts`، والسرُّ من
 *   `shared/config/wasla-qr-secret.ts` (fail-closed).
 * الحالة: منفّذ فعلياً — WR-60 (ADR 0322). بلا مسارِ HTTP في المرحلة 0.
 * ينتمي إلى: infrastructure/identity
 *
 * التحقّقُ يأخذُ **الإصدارَ الحاليَّ** من المُستدعي (من `wasla_identities`): رمزٌ
 *   صحيحُ التوقيعِ بإصدارٍ أقدمَ يُرفَضُ `QR_STALE_VERSION` — هذا ما يجعلُ التدويرَ
 *   إبطالًا فعليًّا لا شكليًّا.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  parseWaslaQrToken,
  type WaslaQrClaims,
  type WaslaQrTokenError,
  waslaQrSigningInput,
} from "../../domain/identity/qr-token.ts";
import { isCanonicalWaslaCode } from "../../domain/identity/wasla-code.ts";
import type { WaslaQrSigningSecret } from "../../shared/config/wasla-qr-secret.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";

function sign(secret: WaslaQrSigningSecret, input: string): string {
  return createHmac("sha256", secret.reveal()).update(input, "utf8").digest("base64url");
}

export function signWaslaQrToken(secret: WaslaQrSigningSecret, claims: WaslaQrClaims): string {
  if (!isCanonicalWaslaCode(claims.waslaCode)) throw new Error("signWaslaQrToken: bad wasla code");
  if (!Number.isInteger(claims.version) || claims.version < 1) {
    throw new Error("signWaslaQrToken: bad version");
  }
  const input = waslaQrSigningInput(claims);
  return `${input}.${sign(secret, input)}`;
}

export function verifyWaslaQrToken(
  secret: WaslaQrSigningSecret,
  token: string,
  currentVersionOf: (waslaCode: string) => number | null,
): Result<WaslaQrClaims, WaslaQrTokenError> {
  const parsed = parseWaslaQrToken(token);
  if (!parsed.ok) return parsed;
  const expected = Buffer.from(sign(secret, parsed.value.signingInput), "utf8");
  const given = Buffer.from(parsed.value.signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return err("QR_BAD_SIGNATURE");
  }
  const current = currentVersionOf(parsed.value.waslaCode);
  if (current === null || current !== parsed.value.version) return err("QR_STALE_VERSION");
  return ok({ waslaCode: parsed.value.waslaCode, version: parsed.value.version });
}
