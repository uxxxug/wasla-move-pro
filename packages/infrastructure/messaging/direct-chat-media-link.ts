/**
 * الغرض: `WR-73` (ADR 0335) — رابطُ قراءةِ وسيطِ المحادثةِ المباشرة: قصيرُ العمرِ (120 ث حدّاً
 *   أقصى في الشيفرةِ نفسِها)، موقَّعٌ بالخادم (HMAC-SHA256)، يحملُ مسارًا واحدًا ومعرّفَ تيليجرام
 *   الطرفِ الذي صدرَ له. البوّابةُ تُعيدُ تفويضَ **ذلك المعرّفِ المكتوبِ في الرابط** عندَ كلِّ فتح
 *   (`authorize_direct_chat_attachment_read`) — فلا يتجاوزُ رابطٌ قديمٌ حظراً جديداً ولا انتهاءَ
 *   الثلاثينَ يوماً ولا حذفَ الرسالة.
 *
 * ## الرابطُ وحدَه ليسَ قدرةَ وصول (الخيار «أ»، ADR 0335 البند 14)
 *   الرمزُ يُثبِتُ المسارَ والطرفَ الذي صدرَ له والعمر؛ و**فتحُه يتطلّبُ جلسةَ ذلك الطرفِ نفسِه**
 *   (`openDirectChatMediaLink`: بلا جلسةٍ 401، وجلسةُ غيرِه 404). الواجهةُ تجلبُه بترويسةِ الجلسة
 *   وتعرضُه من `blob:` محلّيّ، فلا يُعطى رابطُ البوّابةِ لعنصرِ `<img>`/`<video>` أصلًا. التخفيفُ
 *   الإضافيّ كما هو: العمرُ ≤ 120 ث، و60 طلبًا/دقيقة لكلِّ رمز، و`no-store`، ولا مسارَ في الرابط.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/infrastructure/messaging
 * يُستخدم من: `apps/gateway/src/index.ts`.
 *
 * ## المفتاح
 *   مشتقٌّ من سرِّ جلسةِ Mini App بفصلِ مجال (`wasla:direct-chat-media-link:v1`) — لا سرَّ إنتاجٍ
 *   جديد، ولا يصلحُ رمزُ الرابطِ جلسةً ولا العكس. غيابُ السرِّ ⇒ لا روابط (إغلاقٌ آمن).
 */

import { createHmac, timingSafeEqual } from "node:crypto";

const DOMAIN = "wasla:direct-chat-media-link:v1";
const OBJECT_PATH = /^direct\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/;
const TELEGRAM_ID = /^\d{1,20}$/;
/** حدٌّ أعلى لعمرِ الرابطِ مهما طلبَ المُستدعي — يطابقُ القرارَ المعتمَد (120 ث)، لا يتجاوزُه. */
const MAX_TTL_SECONDS = 120;

export interface DirectChatMediaLinkClaims {
  readonly objectPath: string;
  readonly threadId: string;
  readonly attachmentId: string;
  readonly readerTelegramUserId: string;
  readonly expiresAtEpochMs: number;
}

export interface DirectChatMediaLinks {
  issue(input: {
    readonly objectPath: string;
    readonly readerTelegramUserId: string;
    readonly ttlSeconds: number;
  }): { readonly url: string; readonly expiresAtEpochMs: number } | null;
  /** `null` لكلِّ رمزٍ مشوَّهٍ أو مزوَّرٍ أو منتهٍ — بلا تمييز. */
  verify(token: string): DirectChatMediaLinkClaims | null;
}

const b64url = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64url");

export function createDirectChatMediaLinks(input: {
  readonly secret: string;
  /** بادئةُ المسارِ في البوّابة (نسبيٌّ على الأصلِ نفسِه). */
  readonly pathPrefix?: string;
  readonly now?: () => number;
}): DirectChatMediaLinks {
  const key = createHmac("sha256", input.secret).update(DOMAIN).digest();
  const now = input.now ?? Date.now;
  const prefix = input.pathPrefix ?? "/v1/direct/media/";
  const sign = (payload: string) => createHmac("sha256", key).update(payload).digest();

  return {
    issue: ({ objectPath, readerTelegramUserId, ttlSeconds }) => {
      if (!OBJECT_PATH.test(objectPath) || !TELEGRAM_ID.test(readerTelegramUserId)) return null;
      const ttl = Math.min(Math.max(Math.floor(ttlSeconds), 1), MAX_TTL_SECONDS);
      const expiresAtEpochMs = now() + ttl * 1000;
      const payload = b64url(
        JSON.stringify({ v: 1, p: objectPath, u: readerTelegramUserId, e: expiresAtEpochMs }),
      );
      const token = `${payload}.${b64url(sign(payload))}`;
      return { url: `${prefix}${token}`, expiresAtEpochMs };
    },
    verify: (token) => {
      if (typeof token !== "string" || token.length > 600) return null;
      const dot = token.indexOf(".");
      if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
      const payload = token.slice(0, dot);
      let given: Buffer;
      try {
        given = Buffer.from(token.slice(dot + 1), "base64url");
      } catch {
        return null;
      }
      const expected = sign(payload);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      let claims: unknown;
      try {
        claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      } catch {
        return null;
      }
      if (typeof claims !== "object" || claims === null) return null;
      const { v, p, u, e } = claims as Record<string, unknown>;
      if (v !== 1 || typeof p !== "string" || typeof u !== "string" || typeof e !== "number") {
        return null;
      }
      const match = OBJECT_PATH.exec(p);
      if (match === null || !TELEGRAM_ID.test(u) || !Number.isFinite(e) || e <= now()) return null;
      return {
        objectPath: p,
        threadId: match[1] as string,
        attachmentId: match[2] as string,
        readerTelegramUserId: u,
        expiresAtEpochMs: e,
      };
    },
  };
}
