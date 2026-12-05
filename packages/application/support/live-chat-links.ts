/**
 * الغرض: روابطُ «فتح محادثة» العميقةُ إلى بوتِ الدعمِ — تُبنى على بطاقاتِ القروباتِ
 *   (الدعم · الطوارئ · التصعيد) ولوحةِ الإدارةِ، وتُفَكُّ في بوتِ الدعمِ نفسِه.
 * الحالة: منفّذ فعلياً — محادثةُ الدعمِ المباشرةُ (2026-11-16).
 * ينتمي إلى: packages/application/support
 * يُتوقع أن يستخدمه لاحقاً: telegram-support-notifier · telegram-safety-notifier ·
 *   telegram-negotiation-notifier · live-chat-console · لوحةُ الإدارة.
 *
 * ## لماذا رابطٌ لا زرُّ `callback_data`
 *
 * زرُّ الرابطِ يفتحُ محادثةً **خاصّةً** بين الموظّفِ وبوتِ الدعمِ، فما يكتبُه الموظّفُ لا
 * يظهرُ لبقيّةِ القروبِ ولا يُخلَطُ بغيرِه. وحمولةُ `/start` محدودةٌ بـ64 حرفاً من
 * `[A-Za-z0-9_-]` — [Bot API: Deep linking](https://core.telegram.org/bots/features#deep-linking)
 * — والمعرّفُ (36) مع بادئةِ حرفَينِ يسعُها.
 */

/** ما يُفتَحُ: تذكرةٌ · بلاغُ طوارئَ · طلبٌ (راكبُه) · مستخدمٌ · محادثةٌ قائمة. */
export type LiveChatTargetKind = "t" | "s" | "o" | "u" | "c";

export interface LiveChatTarget {
  readonly kind: LiveChatTargetKind;
  readonly id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const KINDS: ReadonlySet<string> = new Set(["t", "s", "o", "u", "c"]);

/** اسمُ بوتِ الدعمِ صالحٌ؟ (`@` اختياريّةٌ في الضبطِ وتُنزَعُ هنا). */
export function normaliseBotUsername(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim().replace(/^@/, "");
  return USERNAME.test(trimmed) ? trimmed : null;
}

/** حمولةُ `/start` للهدف — أو `null` إن كانَ المعرّفُ غيرَ صالح. */
export function liveChatPayload(target: LiveChatTarget): string | null {
  const id = target.id.toLowerCase();
  if (!KINDS.has(target.kind) || !UUID.test(id)) return null;
  return `${target.kind}_${id}`;
}

/**
 * الرابطُ العميقُ — أو `null` حين لا بوتَ دعمٍ مضبوطاً (فلا يظهرُ الزرُّ أصلاً: زرٌّ يفتحُ
 * بوتاً غيرَ موجودٍ أسوأُ من غيابِه).
 */
export function liveChatDeepLink(
  botUsername: string | null | undefined,
  target: LiveChatTarget,
): string | null {
  const username = normaliseBotUsername(botUsername);
  const payload = liveChatPayload(target);
  if (username === null || payload === null) return null;
  return `https://t.me/${username}?start=${payload}`;
}

/** يفكُّ حمولةَ `/start` — أو `null` إن لم تكن هدفَ محادثة. */
export function parseLiveChatPayload(payload: string | null | undefined): LiveChatTarget | null {
  if (payload === null || payload === undefined) return null;
  const match = /^([tsouc])_([0-9a-fA-F-]{36})$/.exec(payload.trim());
  if (match === null) return null;
  const kind = match[1] as LiveChatTargetKind;
  const id = (match[2] ?? "").toLowerCase();
  return UUID.test(id) ? { kind, id } : null;
}
