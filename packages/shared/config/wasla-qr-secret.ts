/**
 * الغرض: قراءةُ سرِّ توقيعِ رموزِ QR لمعرّفِ وصلةَ (`WASLA_QR_SIGNING_SECRET`)
 *   **بإغلاقٍ عندَ الشكِّ (fail-closed)**: الغائبُ والفارغُ والمسافاتُ والقصيرُ
 *   والضعيفُ والنائبُ (`changeme`…) كلُّها رفضٌ بسببٍ مصنَّفٍ، ولا توقيعَ بسرٍّ
 *   افتراضيٍّ أبدًا.
 * الحالة: منفّذ فعلياً — WR-60 (ADR 0322). لا يُقرأُ زمنَ الإقلاعِ في المرحلة 0
 *   ولا يُسقِطُه: لا مسارَ يُوقِّعُ بعدُ. أوّلُ مستهلكٍ (1A) يستدعي القارئَ ويردُّ
 *   503 عندَ الرفضِ كما يفعلُ `MINIAPP_SESSION_SECRET`.
 * ينتمي إلى: shared/config
 *
 * **لا تظهرُ القيمةُ في أيِّ سجلٍّ أو خطأ**: الخطأُ سببٌ مصنَّفٌ وطولٌ لا نصٌّ،
 *   والسرُّ المقبولُ مُغلَّفٌ في كائنٍ يُعيدُ `[redacted]` عندَ `toString`/`toJSON`
 *   و`util.inspect`، فلا يتسرّبُ بقالبِ نصٍّ ولا بـ`JSON.stringify` ولا بـ`console.log`.
 *   واسمُ المتغيّرِ في قائمةِ `scripts/check-secret-logging.ts`.
 */

import { err, ok, type Result } from "../result/index.ts";

export const WASLA_QR_SIGNING_SECRET_ENV = "WASLA_QR_SIGNING_SECRET" as const;
/** أقصرُ سرٍّ مقبولٍ بالبايتات (UTF-8) — 256 بتًّا، طولُ مفتاحِ HMAC-SHA256. */
export const MIN_WASLA_QR_SECRET_BYTES = 32;
/** أقلُّ عددِ محارفَ **مختلفةٍ**: يرفضُ `aaaa…` و`abab…` وأمثالَهما. */
export const MIN_WASLA_QR_SECRET_DISTINCT_CHARS = 12;

/** مقاطعُ تدلُّ على قيمةٍ نائبةٍ نُسخت من مثالٍ لا سرٍّ مُولَّد. */
const PLACEHOLDER_MARKERS = [
  "changeme",
  "change_me",
  "change-me",
  "replace",
  "example",
  "placeholder",
  "your_secret",
  "your-secret",
  "yoursecret",
  "secret",
  "password",
  "xxxx",
  "dummy",
] as const;

export type WaslaQrSecretRejection =
  | "QR_SECRET_MISSING"
  | "QR_SECRET_EMPTY"
  | "QR_SECRET_TOO_SHORT"
  | "QR_SECRET_LOW_ENTROPY"
  | "QR_SECRET_PLACEHOLDER";

const REDACTED = "[redacted]";

/** غلافٌ لا يكشفُ قيمتَه إلّا لمن يطلبُها صراحةً بـ`reveal()` ليُوقِّع. */
export class WaslaQrSigningSecret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  /** للتوقيعِ وحدَه — لا تُمرِّرْه إلى سجلٍّ. */
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return REDACTED;
  }
  toJSON(): string {
    return REDACTED;
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return REDACTED;
  }
}

/** الحكمُ على قيمةٍ مفردةٍ — منفصلٌ عن البيئةِ ليُختبَرَ بلا `process.env`. */
export function judgeWaslaQrSecret(
  raw: string | undefined,
): Result<WaslaQrSigningSecret, WaslaQrSecretRejection> {
  if (raw === undefined) return err("QR_SECRET_MISSING");
  const value = raw.trim();
  if (value.length === 0) return err("QR_SECRET_EMPTY");
  if (new TextEncoder().encode(value).length < MIN_WASLA_QR_SECRET_BYTES) {
    return err("QR_SECRET_TOO_SHORT");
  }
  const lower = value.toLowerCase();
  if (PLACEHOLDER_MARKERS.some((m) => lower.includes(m))) return err("QR_SECRET_PLACEHOLDER");
  if (new Set(value).size < MIN_WASLA_QR_SECRET_DISTINCT_CHARS) {
    return err("QR_SECRET_LOW_ENTROPY");
  }
  return ok(new WaslaQrSigningSecret(value));
}

/** يقرأُ من مصدرِ البيئةِ (افتراضيًّا `process.env`). */
export function readWaslaQrSigningSecret(
  source: Readonly<Record<string, string | undefined>> = process.env,
): Result<WaslaQrSigningSecret, WaslaQrSecretRejection> {
  return judgeWaslaQrSecret(source.WASLA_QR_SIGNING_SECRET);
}
