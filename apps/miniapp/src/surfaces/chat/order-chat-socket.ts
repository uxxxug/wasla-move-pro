/**
 * الغرض: `WR-04` — مقبسُ غرفةِ المحادثة: ينضمُّ بعدَ كلِّ اتّصالٍ (والعودةُ
 *   اتّصالٌ جديدٌ)، ويُبلِغُ المنادي بـ«جديدٌ» أو «عدتُ»، والمنادي يسترجعُ.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 *
 * ## لِمَ `polling` لا `websocket`
 *
 * لأنَّ Mini App يصلُ البوابةَ عبرَ إعادةِ كتابةِ مسارِ `/socket.io/*` على
 * أصلِه (`render.yaml`)، وسياسةُ `connect-src 'self'` تفرضُ الأصلَ نفسَه؛
 * وإعادةُ الكتابةِ هذه تُمرِّرُ HTTP ولا تُمرِّرُ ترقيةَ WebSocket — قيسَ في
 * 2026-10-12: الترقيةُ عبرَ أصلِ Mini App تُجابُ 400، والاستطلاعُ 200.
 * فالنقلُ استطلاعٌ طويلٌ صراحةً، ولا يحاولُ الترقيةَ (`upgrade: false`).
 */

import { io, type Socket } from "socket.io-client";
import { getSession } from "../../identity/session.ts";

export interface ChatSocketHandlers {
  /** وصلت إشارةٌ بأنَّ في الغرفةِ جديداً. */
  readonly onUpdate: (lastSeq: number) => void;
  /** انضمَّ المقبسُ (أوّلَ مرّةٍ أو بعدَ عودة) — يسترجعُ المنادي ما فاتَه. */
  readonly onJoined: () => void;
  /** انقطعَ أو رُفِضَ — يعودُ المنادي إلى الاستطلاعِ الدوريّ. */
  readonly onLost: () => void;
  /** `WR-52` — تغيّرت المكالمةُ في القاعدة (رنينٌ، ردٌّ، إنهاء). */
  readonly onCallState?: (callId: string, state: string) => void;
  /** `WR-52` — إشارةُ WebRTC من الطرفِ الآخر (الدورُ ختمُ الخادم). */
  readonly onCallSignal?: (callId: string, fromRole: string, data: Record<string, unknown>) => void;
  /** `WR-53` — الطرفُ الآخرُ أمامَ المحادثةِ أو غابَ عنها. */
  readonly onPresence?: (fromRole: string, active: boolean) => void;
  /** `WR-53` — الطرفُ الآخرُ يكتبُ الآن. */
  readonly onTyping?: (fromRole: string) => void;
  /** `WR-75` (ADR 0337) — بطاقاتُ الغرفةِ المباشرةِ تغيّرت: إشارةٌ بلا حمولة، فالعميلُ يقرأُ من جديد. */
  readonly onCardsChanged?: () => void;
}

export interface ChatSocketHandle {
  readonly close: () => void;
  /** `WR-52` — يُرسِلُ إشارةَ WebRTC إلى الطرفِ الآخرِ عبرَ الغرفة. */
  readonly sendCallSignal?: (callId: string, data: Record<string, unknown>) => void;
  /** `WR-53` — أنا أمامَ المحادثة (يُجدَّدُ دوريّاً) أو غبتُ عنها. */
  readonly sendPresence?: (active: boolean) => void;
  /** `WR-53` — أكتبُ الآن (الخادمُ يحدُّ التكرار). */
  readonly sendTyping?: () => void;
}

export type ChatSocketFactory = (orderId: string, handlers: ChatSocketHandlers) => ChatSocketHandle;

function socketBaseUrl(): string {
  const base = import.meta.env.VITE_WASLAH_API_BASE;
  if (typeof base === "string" && base.length > 0) return base.replace(/\/$/, "");
  return "";
}

export const productionChatSocket: ChatSocketFactory = (orderId, handlers) => {
  const session = getSession();
  if (session === null) {
    handlers.onLost();
    return { close: () => undefined };
  }
  const socket: Socket = io(socketBaseUrl(), {
    auth: { sessionToken: session.accessToken },
    transports: ["polling"],
    upgrade: false,
    reconnection: true,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 10_000,
  });
  socket.on("connect", () => {
    socket.emit("chat:join", { orderId });
  });
  socket.on("chat:joined", () => handlers.onJoined());
  socket.on("chat:update", (payload: { orderId?: unknown; lastSeq?: unknown }) => {
    if (payload?.orderId === orderId && typeof payload.lastSeq === "number") {
      handlers.onUpdate(payload.lastSeq);
    }
  });
  socket.on("call:state", (payload: { orderId?: unknown; callId?: unknown; state?: unknown }) => {
    if (
      payload?.orderId === orderId &&
      typeof payload.callId === "string" &&
      typeof payload.state === "string"
    ) {
      handlers.onCallState?.(payload.callId, payload.state);
    }
  });
  socket.on(
    "call:signal",
    (payload: { orderId?: unknown; callId?: unknown; from_role?: unknown; data?: unknown }) => {
      if (
        payload?.orderId === orderId &&
        typeof payload.callId === "string" &&
        typeof payload.from_role === "string" &&
        typeof payload.data === "object" &&
        payload.data !== null
      ) {
        handlers.onCallSignal?.(
          payload.callId,
          payload.from_role,
          payload.data as Record<string, unknown>,
        );
      }
    },
  );
  socket.on(
    "chat:presence",
    (payload: { orderId?: unknown; from_role?: unknown; active?: unknown }) => {
      if (
        payload?.orderId === orderId &&
        typeof payload.from_role === "string" &&
        typeof payload.active === "boolean"
      ) {
        handlers.onPresence?.(payload.from_role, payload.active);
      }
    },
  );
  socket.on("chat:typing", (payload: { orderId?: unknown; from_role?: unknown }) => {
    if (payload?.orderId === orderId && typeof payload.from_role === "string") {
      handlers.onTyping?.(payload.from_role);
    }
  });
  socket.on("cards:changed", (payload: { orderId?: unknown }) => {
    if (payload?.orderId === orderId) handlers.onCardsChanged?.();
  });
  socket.on("chat:error", () => handlers.onLost());
  socket.on("disconnect", () => handlers.onLost());
  socket.on("connect_error", () => handlers.onLost());
  return {
    sendCallSignal: (callId, data) => {
      socket.emit("call:signal", { orderId, callId, data });
    },
    sendPresence: (active) => {
      if (socket.connected) socket.emit("chat:presence", { orderId, active });
    },
    sendTyping: () => {
      if (socket.connected) socket.emit("chat:typing", { orderId });
    },
    close: () => {
      socket.emit("chat:leave", { orderId });
      socket.close();
    },
  };
};
