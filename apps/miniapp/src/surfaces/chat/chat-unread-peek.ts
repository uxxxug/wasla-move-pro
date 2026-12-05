/**
 * الغرض: `WR-54` (ADR 0316) — «هل في المحادثةِ رسالةٌ لم أقرأها؟» من خارجِ غرفةِ المحادثة
 *   (بطاقةُ «رحلتُك قائمة» في رئيسةِ الراكب). سؤالٌ خفيفٌ بلا رسائل: `GET …/chat?after=<أقصى>`
 *   يُعيدُ الرأسَ و`unread` وصفحةً فارغة، فلا يُحمَّلُ هنا شيءٌ من وحدةِ المحادثةِ الثقيلة.
 * الحالة: منفّذ فعلياً — `WR-54`.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 *
 * ما لا يفعلُه: لا يُعلِّمُ شيئاً مقروءاً (القراءةُ تُعلَّمُ من الغرفةِ وحدَها)، ولا يسألُ والصفحةُ
 *   مخفيّة، وفشلُ السؤالِ صمتٌ (صفر) لا خطأٌ يُعرَض — المؤشِّرُ تحسينٌ لا شرطُ عمل.
 */

import { useEffect, useState } from "react";
import { apiFetch } from "../../api/client.ts";

/** فترةُ السؤالِ — أبطأُ من الغرفةِ المفتوحةِ عمداً (لا ضغطَ على حدِّ المعدَّل). */
export const UNREAD_PEEK_INTERVAL_MS = 20_000;

interface PeekWire {
  readonly ok?: boolean;
  readonly unread?: unknown;
}

export type UnreadPeek = (orderId: string) => Promise<number>;

/** عددُ غيرِ المقروءِ أو صفرٌ لكلِّ ما سواه (رفضٌ · شكلٌ غريب). */
export function unreadFromWire(wire: PeekWire): number {
  if (wire.ok !== true) return 0;
  const n = wire.unread;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0;
}

export const productionUnreadPeek: UnreadPeek = async (orderId) =>
  unreadFromWire(
    await apiFetch<PeekWire>(
      `/v1/orders/${encodeURIComponent(orderId)}/chat?after=${String(Number.MAX_SAFE_INTEGER)}`,
      { method: "GET" },
    ),
  );

export function useChatUnread(
  orderId: string | null,
  peek: UnreadPeek = productionUnreadPeek,
  intervalMs: number = UNREAD_PEEK_INTERVAL_MS,
): number {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (orderId === null) {
      setUnread(0);
      return;
    }
    let alive = true;
    const ask = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      peek(orderId)
        .then((n) => {
          if (alive) setUnread(n);
        })
        .catch(() => {});
    };
    ask();
    // سلسلةُ مؤقّتاتٍ لا `setInterval` (F1-07): لا تتراكمُ النداءاتُ إن أبطأت الشبكة.
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      ask();
      timer = setTimeout(next, intervalMs);
    };
    timer = setTimeout(next, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") ask();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [orderId, peek, intervalMs]);
  return unread;
}
