/**
 * الغرض: `WR-73` (ADR 0335) — حدودُ وسائطِ المحادثةِ المباشرةِ وفحصُها. الفحصُ والتنظيفُ نفسُهما
 *   في محادثةِ الطلب (`inspectChatMedia`: النوعُ من البايتاتِ لا من `Content-Type`، وإسقاطُ
 *   EXIF/GPS/XMP من الصورة، وتعطيلُ صناديقِ الوصفِ في الفيديو)، والحدودُ أضيقُ: الفيديو مقطعٌ
 *   قصيرٌ (30 ثانيةً حدّاً أقصى، 20 MiB). لا مستنداتٍ ولا ملفّاتٍ عامّة.
 * الحالة: منفّذ فعلياً — دوالُّ نقيّةٌ بلا شبكةٍ ولا قاعدة.
 * ينتمي إلى: packages/domain/messaging
 * يُستخدم من: `packages/application/messaging/direct-chat-media.ts`.
 */

import {
  CHAT_MEDIA_LIMITS,
  type ChatMediaKind,
  type ChatMediaVerdict,
  inspectChatMedia,
} from "./chat-media.ts";
import { measureMediaDurationMs } from "./media-timing.ts";

/** مصدرٌ واحدٌ للحدود — يُطابقُ قيودَ `direct_chat_attachments` و`reserve_direct_chat_attachment`. */
export const DIRECT_CHAT_MEDIA_LIMITS = Object.freeze({
  imageMaxBytes: CHAT_MEDIA_LIMITS.imageMaxBytes,
  voiceMaxBytes: CHAT_MEDIA_LIMITS.voiceMaxBytes,
  voiceMinMs: CHAT_MEDIA_LIMITS.voiceMinMs,
  voiceMaxMs: CHAT_MEDIA_LIMITS.voiceMaxMs,
  /** مقطعٌ قصير: 20 MiB وثلاثونَ ثانيةً بلا هامش (المدّةُ من الحاويةِ إن أعلنَتها). */
  videoMaxBytes: 20 * 1024 * 1024,
  videoMinMs: CHAT_MEDIA_LIMITS.videoMinMs,
  videoMaxMs: 30_000,
  /** عمرُ رابطِ القراءة — والبوّابةُ تُعيدُ التفويضَ عندَ كلِّ فتحٍ له. */
  readTtlSeconds: 120,
  /** حصّةُ المُرسِلِ في الغرفةِ في كلِّ 24 ساعة (تُطابقُ `direct_chat_media_quota()`). */
  perSenderDailyQuota: 30,
  /** الاستبقاء: 30 يوماً من وقتِ الرفع، لا يُمدَّدُ بفتحٍ ولا عرض. */
  retentionDays: 30,
});

export const DIRECT_CHAT_MEDIA_MAX_BYTES: Readonly<Record<ChatMediaKind, number>> = Object.freeze({
  image: DIRECT_CHAT_MEDIA_LIMITS.imageMaxBytes,
  voice: DIRECT_CHAT_MEDIA_LIMITS.voiceMaxBytes,
  video: DIRECT_CHAT_MEDIA_LIMITS.videoMaxBytes,
});

/**
 * الحكمُ الواحدُ للمحادثةِ المباشرة:
 *   ١. ما يتجاوزُ حدَّ الحجمِ يُرفَضُ قبلَ الفحص.
 *   ٢. الصوتُ والفيديو: المدّةُ **تُقاسُ من محتوى الملفّ** (`measureMediaDurationMs` — أكبرُ الأدلّةِ
 *      الزمنيّة، ويشملُ MP4 المجزّأ وWebM بلا `Duration`). تصريحُ العميلِ (`declaredDurationMs`)
 *      **يُتجاهَلُ تمامًا** هنا؛ وإن تعذّرَ القياسُ رُفِضَ الملفُّ `duration` — لا مدّةَ مجهولة.
 *   ٣. الحدودُ بلا هامش: الصوتُ 0.3–120 ث، والفيديو 0.3–30 ث.
 *   ٤. ثمّ `inspectChatMedia` (البصمةُ والتنظيف) بالمدّةِ المُقاسةِ وحدَها.
 */
export function inspectDirectChatMedia(input: {
  readonly kind: ChatMediaKind;
  readonly bytes: Uint8Array;
  /** يُقبَلُ للتوافقِ مع المسارِ المشترك ولا يُستعمَل: المدّةُ من الخادمِ وحدَه. */
  readonly declaredDurationMs?: number | null;
}): ChatMediaVerdict {
  if (input.bytes.length > DIRECT_CHAT_MEDIA_MAX_BYTES[input.kind]) {
    return { ok: false, reason: "too_large" };
  }
  if (input.kind === "image") return inspectChatMedia({ kind: "image", bytes: input.bytes });

  const raw = measureMediaDurationMs(input.bytes);
  // تقريبٌ إلى الأعلى: الكسرُ لا يُدخِلُ مقطعًا فوقَ الحدّ (30000.4 ⇒ 30001 ⇒ مرفوض).
  const measured = raw === null || !Number.isFinite(raw) ? null : Math.ceil(raw);
  const verdict = inspectChatMedia({
    kind: input.kind,
    bytes: input.bytes,
    declaredDurationMs: measured,
  });
  if (!verdict.ok) return verdict;
  if (measured === null) return { ok: false, reason: "duration" };
  const [min, max] =
    input.kind === "video"
      ? [DIRECT_CHAT_MEDIA_LIMITS.videoMinMs, DIRECT_CHAT_MEDIA_LIMITS.videoMaxMs]
      : [DIRECT_CHAT_MEDIA_LIMITS.voiceMinMs, DIRECT_CHAT_MEDIA_LIMITS.voiceMaxMs];
  if (measured < min || measured > max) return { ok: false, reason: "duration" };
  if (verdict.kind === "image") return verdict;
  return { ...verdict, durationMs: measured, durationSource: "container" };
}

/** موعدُ انتهاءِ مرفقٍ رُفِعَ في `uploadedAt` — للعرضِ والاختبار؛ القاعدةُ تكتبُه وتُثبِتُه. */
export function directChatMediaExpiry(uploadedAt: Date): Date {
  return new Date(uploadedAt.getTime() + DIRECT_CHAT_MEDIA_LIMITS.retentionDays * 86_400_000);
}
