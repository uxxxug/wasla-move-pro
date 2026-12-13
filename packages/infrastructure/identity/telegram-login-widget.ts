/**
 * الغرض: التحقّقُ على الخادمِ من بياناتِ «تسجيل الدخول بتيليجرام» (Telegram Login Widget)
 *   كما تنصُّ مواصفةُ تيليجرام: https://core.telegram.org/widgets/login#checking-authorization
 *   — البند `WR-92`.
 * الحالة: منفّذ فعلياً — 2026-12-13.
 * ينتمي إلى: infrastructure/identity
 * يُستخدم من: `apps/gateway/src/routes/session-telegram-login.ts` عبرَ
 *   `exchangeTelegramSession` نفسِها التي يمرُّ بها `initData` (لا مُصدِرَ جلساتٍ ثانٍ).
 *
 * ## الفرقُ عن `initData` (وهوَ ما يجعلُ هذا ملفًّا مستقلًّا)
 *   ــ المفتاحُ السرّيُّ هنا `SHA256(bot_token)` لا `HMAC_SHA256("WebAppData", bot_token)`.
 *      خلطُ الاثنينِ يجعلُ توقيعَ أحدِهما مقبولًا في الآخر؛ فلكلٍّ موثِّقُه.
 *   ــ الحقولُ مسطّحةٌ (`id`, `first_name`, `last_name`, `username`, `photo_url`,
 *      `auth_date`, `hash`) لا حقلُ `user` بصيغةِ JSON.
 *
 * ## الصيغةُ القانونيّة (`canonicalTelegramLoginPayload`)
 *   الواجهةُ تُرسِلُ كائنَ JSON؛ والمسارُ يُحوِّلُه نصًّا قانونيًّا واحدًا (مفاتيحُ مرتّبةٌ
 *   ثمَّ ترميزُ `URLSearchParams`) قبلَ التحقّق. فيتحقّقُ الموثِّقُ من النصِّ نفسِه الذي
 *   يستهلكُه حارسُ الإعادة؛ وإعادةُ ترتيبِ المفاتيحِ لا تُنتِجُ بصمةً جديدةً تتجاوزُ الحارس.
 *   وأيُّ حقلٍ إضافيٍّ يدخلُ سلسلةَ الفحصِ فيُفسِدُ التوقيعَ — فلا يُهرَّبُ حقلٌ غيرُ موقَّع.
 *
 * ## ما لا يفعلُه عن قصد
 *   ــ لا يُسجِّلُ الحمولةَ ولا `hash` ولا رمزَ البوت.
 *   ــ لا يقبلُ قيمةً متداخلةً (كائنًا أو مصفوفة) ولا مفتاحًا خارجَ `[a-z_]`.
 *   ــ الطزاجةُ تُفحَصُ **بعدَ** التوقيع: لا يُكشَفُ للمهاجمِ أيُّ الفحصَينِ أسقطَه قبلَ أن يُثبِتَ التوقيع.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type {
  TelegramIdentityProof,
  TelegramIdentityVerifier,
  TelegramProofRejection,
  TelegramProofRejectionReason,
} from "../../application/identity/ports.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";
import type { SigningBot } from "./telegram-init-data.ts";

/** نافذةُ الطزاجة: الأداةُ تُحوِّلُ فورَ الموافقةِ، فخمسُ دقائقَ تكفي وتُضيِّقُ الإعادة. */
export const TELEGRAM_LOGIN_MAX_AGE_SECONDS = 300;
/** انحرافُ ساعةٍ مقبولٌ نحوَ المستقبل — مثلُ `initData`. */
export const TELEGRAM_LOGIN_FUTURE_SKEW_SECONDS = 60;
/** حدُّ الحقول: المواصفةُ سبعةُ حقول؛ وما فوقَ ستّةَ عشرَ ليس أداةَ دخول. */
export const TELEGRAM_LOGIN_MAX_FIELDS = 16;

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const KEY_PATTERN = /^[a-z_]{1,32}$/;
const MAX_VALUE_LENGTH = 1024;

export interface TelegramLoginVerifierOptions {
  readonly bots: readonly SigningBot[];
  readonly maxAgeSeconds?: number;
  readonly futureSkewSeconds?: number;
}

function rejection(reason: TelegramProofRejectionReason): TelegramProofRejection {
  return { code: "TELEGRAM_PROOF_REJECTED", reason };
}

/**
 * يحوِّلُ جسمَ JSON الواردَ نصًّا قانونيًّا، أو `null` إن لم يكن كائنًا مسطّحًا صالحًا.
 * الأعدادُ تُكتَبُ بصيغتِها العشريّةِ (`id` و`auth_date` أعدادٌ في أداةِ تيليجرام).
 */
export function canonicalTelegramLoginPayload(body: unknown): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const entries = Object.entries(body as Record<string, unknown>);
  if (entries.length === 0 || entries.length > TELEGRAM_LOGIN_MAX_FIELDS) return null;
  const pairs: [string, string][] = [];
  for (const [key, value] of entries) {
    if (!KEY_PATTERN.test(key)) return null;
    let text: string;
    if (typeof value === "string") text = value;
    else if (typeof value === "number" && Number.isSafeInteger(value)) text = String(value);
    else return null;
    if (text.length > MAX_VALUE_LENGTH) return null;
    pairs.push([key, text]);
  }
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return new URLSearchParams(pairs).toString();
}

/** سلسلةُ الفحصِ كما في المواصفة: `key=value` مرتّبةً أبجديًّا بفاصلِ `\n`، بلا `hash`. */
export function loginDataCheckString(pairs: readonly (readonly [string, string])[]): string {
  return pairs
    .filter(([key]) => key !== "hash")
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("\n");
}

function hexEqual(left: string, right: string): boolean {
  if (!HASH_PATTERN.test(left) || !HASH_PATTERN.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

/** يوقِّعُ حمولةً — للاختباراتِ وأداةِ التمرينِ وحدَهما؛ لا يُستدعى في مسارِ الإنتاج. */
export function signTelegramLoginPayload(
  fields: Readonly<Record<string, string | number>>,
  botToken: string,
): string {
  const pairs = Object.entries(fields).map(([k, v]) => [k, String(v)] as const);
  const secret = createHash("sha256").update(botToken).digest();
  return createHmac("sha256", secret).update(loginDataCheckString(pairs)).digest("hex");
}

export function createTelegramLoginWidgetVerifier(
  options: TelegramLoginVerifierOptions,
): TelegramIdentityVerifier {
  const maxAge = options.maxAgeSeconds ?? TELEGRAM_LOGIN_MAX_AGE_SECONDS;
  const skew = options.futureSkewSeconds ?? TELEGRAM_LOGIN_FUTURE_SKEW_SECONDS;
  const bots = options.bots
    .filter((bot) => bot.token.length > 0)
    .map((bot) => ({ name: bot.name, secret: createHash("sha256").update(bot.token).digest() }));

  return {
    verify(
      canonical: string,
      nowSeconds: number,
    ): Result<TelegramIdentityProof, TelegramProofRejection> {
      if (typeof canonical !== "string" || canonical.trim().length === 0) {
        return err(rejection("EMPTY"));
      }
      if (bots.length === 0) return err(rejection("NO_SIGNING_BOT_CONFIGURED"));

      const params = new URLSearchParams(canonical);
      const pairs = [...params.entries()];
      if (pairs.length === 0 || pairs.length > TELEGRAM_LOGIN_MAX_FIELDS) {
        return err(rejection("MALFORMED"));
      }
      if (new Set(pairs.map(([key]) => key)).size !== pairs.length) {
        const hashes = params.getAll("hash");
        return err(rejection(hashes.length > 1 ? "HASH_DUPLICATED" : "MALFORMED"));
      }
      const receivedHash = params.get("hash");
      if (receivedHash === null) return err(rejection("HASH_MISSING"));
      if (!HASH_PATTERN.test(receivedHash)) return err(rejection("MALFORMED"));

      const rawAuthDate = params.get("auth_date");
      if (rawAuthDate === null || rawAuthDate.length === 0) {
        return err(rejection("AUTH_DATE_MISSING"));
      }
      if (!/^\d{1,15}$/.test(rawAuthDate)) return err(rejection("AUTH_DATE_MALFORMED"));
      const authDateSeconds = Number(rawAuthDate);
      if (!Number.isSafeInteger(authDateSeconds) || authDateSeconds <= 0) {
        return err(rejection("AUTH_DATE_MALFORMED"));
      }

      const checkString = loginDataCheckString(pairs);
      let signedBy: string | null = null;
      for (const bot of bots) {
        const expected = createHmac("sha256", bot.secret).update(checkString).digest("hex");
        if (hexEqual(expected, receivedHash)) {
          signedBy = bot.name;
          break;
        }
      }
      if (signedBy === null) return err(rejection("SIGNATURE_MISMATCH"));

      if (authDateSeconds > nowSeconds + skew) return err(rejection("AUTH_DATE_IN_FUTURE"));
      if (nowSeconds - authDateSeconds > maxAge) return err(rejection("AUTH_DATE_STALE"));

      const rawId = params.get("id");
      if (rawId === null || rawId.length === 0) return err(rejection("USER_MISSING"));
      if (!/^\d{1,16}$/.test(rawId)) return err(rejection("USER_MALFORMED"));
      const id = Number(rawId);
      if (!Number.isSafeInteger(id) || id <= 0) return err(rejection("USER_MALFORMED"));

      const text = (key: string): string | undefined => {
        const value = params.get(key);
        return value === null || value.length === 0 ? undefined : value;
      };
      const username = text("username");
      const firstName = text("first_name");
      const lastName = text("last_name");
      return ok({
        telegramUserId: String(id),
        bot: signedBy,
        authDateSeconds,
        ...(username === undefined ? {} : { username }),
        ...(firstName === undefined ? {} : { firstName }),
        ...(lastName === undefined ? {} : { lastName }),
      });
    },
  };
}
