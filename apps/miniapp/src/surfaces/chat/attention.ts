/**
 * الغرض: `WR-52` (ADR 0314) — «هل المستخدمُ أمامَ الشاشةِ فعلاً؟».
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `OrderChat.tsx` — يُقدِّمُ موضعَ القراءةِ ما دامَ المستخدمُ منتبهاً وحدَه.
 *
 * السببُ: كانَ فتحُ لوحةِ المحادثةِ كافياً لتعليمِ كلِّ رسالةٍ «مقروءة» ولو كانَ التطبيقُ
 * في الخلفيّةِ أو تيليجرامُ مصغَّراً، فيلغي العاملُ إشعارَ الرسالةِ قبلَ إرسالِه
 * (`claim_notification_delivery` ⇐ `last_read_seq >= seq`) — فلا يصلُ الطرفَ الآخرَ شيء.
 * الانتباهُ هنا = الصفحةُ ظاهرةٌ (`visibilityState`) **و**تيليجرامُ لم يُعلِن أنّ التطبيقَ
 * غيرُ نشط (`isActive`/`deactivated`، Bot API 8.0). المضيفُ الأقدمُ بلا `isActive` يُعامَلُ نشطاً.
 */

import { useEffect, useState } from "react";
import { getViewport, onTelegramEvent } from "../../tg/index.ts";

export interface AttentionSource {
  /** القراءةُ الآنيّة. */
  readonly read: () => boolean;
  /** يشتركُ في التغيّرِ ويُعيدُ إلغاءَ الاشتراك. */
  readonly subscribe: (onChange: () => void) => () => void;
}

export function readDocumentAttention(): boolean {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  const viewport = getViewport();
  return viewport === null ? true : viewport.isActive;
}

/** المصدرُ الحقيقيّ: المتصفّحُ + تيليجرام. */
export const DOCUMENT_ATTENTION: AttentionSource = {
  read: readDocumentAttention,
  subscribe: (onChange) => {
    const offActivated = onTelegramEvent("activated", onChange);
    const offDeactivated = onTelegramEvent("deactivated", onChange);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onChange);
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onChange);
      window.addEventListener("pageshow", onChange);
    }
    return () => {
      offActivated();
      offDeactivated();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onChange);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onChange);
        window.removeEventListener("pageshow", onChange);
      }
    };
  },
};

/** مصدرٌ ثابتٌ للاختبار (أو لمضيفٍ بلا أحداث). */
export function fixedAttention(value: boolean): AttentionSource {
  return { read: () => value, subscribe: () => () => undefined };
}

export function useAttention(source: AttentionSource = DOCUMENT_ATTENTION): boolean {
  const [attended, setAttended] = useState(() => source.read());
  useEffect(() => {
    const sync = () => setAttended(source.read());
    sync();
    return source.subscribe(sync);
  }, [source]);
  return attended;
}
