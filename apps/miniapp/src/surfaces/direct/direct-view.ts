/**
 * `WR-55` (ADR 0317) — أحكامُ عرضٍ صرفةٌ للمحادثةِ المباشرة (بلا React ولا شبكة).
 * الإذنُ نفسُه حكمُ الخادم (`writable`/`reason`)؛ هنا ترتيبُ القائمةِ ونصُّ الوقت.
 */

import { latinDigitsLocale } from "../../system/latin-digits.ts";
import type { DirectThreadView } from "../chat/order-chat-client.ts";

/** الأحدثُ رسالةً أوّلاً، ثمَّ غيرُ المقروء، ثمَّ الاسم — ترتيبٌ ثابتٌ لا يقفزُ بين قراءتين. */
export function byRecentActivity<
  T extends { readonly state: DirectThreadView; readonly firstName: string | null },
>(items: readonly T[]): readonly T[] {
  return [...items].sort((a, b) => {
    const at = a.state.lastMessageAt === null ? 0 : Date.parse(a.state.lastMessageAt) || 0;
    const bt = b.state.lastMessageAt === null ? 0 : Date.parse(b.state.lastMessageAt) || 0;
    if (at !== bt) return bt - at;
    if (a.state.unread !== b.state.unread) return b.state.unread - a.state.unread;
    return (a.firstName ?? "").localeCompare(b.firstName ?? "");
  });
}

/** لحظةٌ مستقبليّةٌ ما زالت قائمة؟ (`null`/ماضٍ/غيرُ مقروءٍ ⇒ لا). */
export function stillAhead(iso: string | null, now: number): boolean {
  if (iso === null) return false;
  const at = Date.parse(iso);
  return Number.isFinite(at) && at > now;
}

/** الساعةُ والدقيقةُ بلغةِ الواجهة — «حتّى ١٤:٣٠». غيرُ مقروءةٍ ⇒ `null`. */
export function clockText(iso: string | null, language: string): string | null {
  if (iso === null) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(
      language === "ar" ? "ar-SA-u-nu-latn" : latinDigitsLocale(language),
      {
        hour: "2-digit",
        minute: "2-digit",
      },
    ).format(at);
  } catch {
    return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  }
}

/** الحرفُ الأوّلُ للصورةِ الرمزيّة؛ لا اسمَ ⇒ `null` (تُرسَمُ أيقونةٌ بدلَه). */
export function initialOf(name: string | null): string | null {
  const trimmed = name?.trim() ?? "";
  if (trimmed.length === 0) return null;
  return Array.from(trimmed)[0]?.toUpperCase() ?? null;
}
