/**
 * الغرض: `WR-04` — قناةُ Socket.IO لغرفةِ محادثةِ الطلب: إشارةُ «جديدٌ» تصلُ
 *   الطرفَ الآخرَ فورَ الحفظ، والعميلُ يسترجعُ الرسائلَ من الخادمِ بعدَها.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/gateway/src/realtime
 * الحاكم: `docs/adr/0263-order-chat-in-miniapp.md`.
 *
 * ## لِمَ إشارةٌ لا رسالة
 *
 * لأنَّ الحفظَ في القاعدةِ هوَ الحقيقةُ، والقناةُ تسريعٌ لا مصدر: مقبسٌ انقطعَ
 * لحظةَ البثِّ لا يفقدُ شيئاً، فهوَ يسترجعُ «ما بعدَ آخرِ تسلسلٍ رآه» عندَ
 * عودتِه. ولا يمرُّ في القناةِ نصٌّ ولا مرسلٌ ولا معرّفُ عميل.
 *
 * ## ولِمَ لا تخضعُ لحكمِ `live-tracking-policy.ts`
 *
 * لأنَّ قرارَ المالكِ (2026-09-19) يمنعُ **بثَّ موقعِ السائقِ** في الإنتاج،
 * والقناةُ هذه لا تحملُ موقعاً ألبتّةَ — وذاكَ ما يسمحُ به نصُّ الحكمِ نفسُه
 * («أحداثُ حالةٍ لا تحملُ موقعاً»).
 *
 * ## الانضمام
 *
 * `chat:join {orderId}` ⇐ الجلسةُ من `handshake.auth.sessionToken` ⇐ الحكمُ
 * نفسُه الذي يقرأُ به مسارُ HTTP (`canJoinOrderChat`) ⇐ الغرفةُ `order-chat:<id>`.
 * ومن ليسَ طرفاً يُجابُ `chat:error {code: CHAT_NOT_FOUND}` ولا يُضَمّ.
 *
 * ## `WR-52` (ADR 0314) — إشاراتُ المكالمة
 *
 * `call:signal {orderId, callId, data}` من مقبسٍ **منضمٍّ** إلى الغرفةِ وحدَه يُرحَّلُ إلى
 * الطرفِ الآخرِ مختوماً بـ`from_role` (الدورُ من الطلبِ عندَ الانضمام، لا من العميل).
 * `data` وصفُ جلسةِ WebRTC (offer/answer) أو مرشَّحُ ICE — لا صوتَ يمرُّ ههنا.
 * و`call:state {orderId, callId, state}` يُبثُّ بعدَ كلِّ تغيّرٍ في القاعدة.
 * والنسخُ الأخرى تتلقّى الاثنين عبرَ `/internal/realtime/chat-signal` (`onCallRelayed`).
 *
 * ## `WR-53` (ADR 0315) — الحضورُ و«يكتب…»
 *
 * `chat:presence {orderId, active}` من مقبسٍ منضمٍّ: يُكتَبُ في القاعدةِ (`touchPresence` —
 * يحكمُ توقيتَ إشعارِ تيليجرام: الغائبُ يُبلَّغُ فوراً)، ويُرحَّلُ إلى الطرفِ الآخرِ مختوماً بالدور.
 * العميلُ يُجدِّدُه كلَّ 25 ثانيةً والصفحةُ ظاهرة؛ وانقطاعُ المقبسِ يُغيِّبُه.
 * `chat:typing {orderId}` يُرحَّلُ وحدَه (لا قاعدة)، بحدٍّ يمنعُ الإغراق. لا نصَّ يمرُّ في أيٍّ منهما.
 *
 * ## `WR-72` (ADR 0334) — الغرفةُ المباشرةُ تُعيدُ الحكمَ قبلَ كلِّ ترحيل
 *
 * الحظرُ في شبكةِ الثقةِ يقطعُ المحادثةَ المباشرةَ في القاعدة، والمقبسُ المنضمُّ قبلَه ما زالَ في الغرفة.
 * فقبلَ ترحيلِ «يكتب…» أو إشارةِ مكالمةٍ من غرفةٍ مباشرةٍ يُسأَلُ الحكمُ نفسُه (`orderChatMembership`)، وبالترتيب
 * (طابورٌ لكلِّ مقبسٍ فلا تنقلبُ إشاراتُ WebRTC)، والحضورُ لا يُرحَّلُ إلّا إن قبلَته القاعدة. ومن سقطَ عنه الحكمُ
 * يُخرَجُ من الغرفةِ بصمت — لا رمزَ يختلفُ عن غرفةٍ لا وجودَ لها. غرفُ الطلبِ كما هي.
 */

import type { Server as IoServer, Socket as IoSocket } from "socket.io";
import {
  type OrderChatRole,
  type OrderChatSignal,
  type OrderChatStore,
  orderChatMembership,
} from "../../../../packages/application/messaging/order-chat.ts";
import type { OffersSessionVerifier } from "./offers-channel.ts";

export interface ChatChannelDeps {
  readonly io: IoServer;
  readonly sessions: OffersSessionVerifier;
  readonly store: OrderChatStore;
  readonly log?: (event: string, meta: Record<string, unknown>) => void;
  /** `WR-52` — حدثُ مكالمةٍ نشأَ ههنا: يُرسَلُ إلى النسخِ الأخرى. */
  readonly onCallRelayed?: (event: OrderCallEvent) => void;
}

/** `WR-52` — حدثُ مكالمةٍ في الغرفة: حالةٌ من القاعدة، أو إشارةُ WebRTC من طرفٍ إلى الآخر. */
export type OrderCallEvent =
  | {
      readonly type: "state";
      readonly orderId: string;
      readonly callId: string;
      readonly state: string;
    }
  | {
      readonly type: "signal";
      readonly orderId: string;
      readonly callId: string;
      readonly fromRole: OrderChatRole;
      readonly data: Readonly<Record<string, unknown>>;
    }
  | {
      /** `WR-53` — الطرفُ أمامَ المحادثةِ أو غابَ عنها. */
      readonly type: "presence";
      readonly orderId: string;
      readonly fromRole: OrderChatRole;
      readonly active: boolean;
    }
  | {
      /** `WR-53` — الطرفُ يكتبُ الآن. */
      readonly type: "typing";
      readonly orderId: string;
      readonly fromRole: OrderChatRole;
    };

export interface ChatChannel {
  readonly start: () => void;
  readonly stop: () => void;
  readonly publish: (signal: OrderChatSignal) => void;
  /** يبثُّ حدثَ المكالمةِ في الغرفةِ على هذه النسخة (ولا يُرسلُه إلى النسخِ الأخرى). */
  readonly publishCall: (event: OrderCallEvent) => void;
  /**
   * `WR-75` (ADR 0337) — `cards:changed` لغرفةٍ مباشرةٍ على هذه النسخة: لا حمولةَ غيرُ معرّفِ الغرفة، ولكلِّ مقبسٍ
   * بعدَ سؤالِ حكمِه (`WR-72`)؛ فالمحظورُ لا يصلُه ويُخرَجُ بصمت. غرفُ الطلبِ لا بطاقاتِ لها.
   */
  readonly publishCards: (orderId: string) => void;
}

/** حدُّ الإشارةِ الواحدة: وصفُ SDP لصوتٍ وحدَه أقلُّ من 8 كيلوبايت عادةً. */
export const CALL_SIGNAL_MAX_BYTES = 16_384;
const CALL_SIGNAL_TYPES: ReadonlySet<string> = new Set(["offer", "answer", "candidate", "bye"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** مرشَّحاتُ ICE تتدفّقُ دفعاتٍ؛ والحدُّ فوقَها بكثيرٍ وتحتَ ما يُغرِقُ القناة. */
const CALL_SIGNAL_BURST = 120;
const CALL_SIGNAL_WINDOW_MS = 10_000;
/** `WR-53` — أقلُّ فاصلٍ بينَ كتابتَين للحضورِ في القاعدةِ لمقبسٍ واحد (ما لم تتغيّرِ القيمة). */
export const PRESENCE_WRITE_MIN_MS = 10_000;
/** `WR-53` — أقلُّ فاصلٍ بينَ إشارتَي «يكتب…» من مقبسٍ واحد. */
export const TYPING_RELAY_MIN_MS = 2_000;

/** يُصدَّرُ للاختبار — `{orderId}` بمعرّفٍ صالحٍ أو `null`. */
export function readChatOrderId(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const orderId = (payload as Record<string, unknown>).orderId;
  return typeof orderId === "string" && UUID_RE.test(orderId) ? orderId.toLowerCase() : null;
}

/** يُصدَّرُ للاختبار — يقبلُ إشارةً صالحةً أو `null`. */
export function readCallSignal(payload: unknown): {
  readonly orderId: string;
  readonly callId: string;
  readonly data: Record<string, unknown>;
} | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = payload as Record<string, unknown>;
  const { orderId, callId, data } = raw;
  if (typeof orderId !== "string" || !UUID_RE.test(orderId)) return null;
  if (typeof callId !== "string" || !UUID_RE.test(callId)) return null;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const type = (data as Record<string, unknown>).type;
  if (typeof type !== "string" || !CALL_SIGNAL_TYPES.has(type)) return null;
  let size: number;
  try {
    size = JSON.stringify(data).length;
  } catch {
    return null;
  }
  if (size > CALL_SIGNAL_MAX_BYTES) return null;
  return {
    orderId: orderId.toLowerCase(),
    callId: callId.toLowerCase(),
    data: data as Record<string, unknown>,
  };
}

export function chatRoomOf(orderId: string): string {
  return `order-chat:${orderId}`;
}

export function createChatChannel(deps: ChatChannelDeps): ChatChannel {
  let handler: ((socket: IoSocket) => void) | null = null;
  /**
   * `WR-72` — مقابسُ أُخرِجَت من غرفةٍ مباشرةٍ وفي يدِها مكالمةٌ لم يبلغْها `ended`: وحدَه يُسلَّمُ إليها بعدَ الإخراج.
   */
  const lostCalls = new Map<string, Set<IoSocket>>();
  /**
   * `WR-72` — سجلُّ هذه النسخةِ لمقابسِ الغرفِ المباشرةِ التي تستضيفُها. المقبسُ المباشرُ **لا ينضمُّ** إلى غرفةِ
   * Socket.IO، فلا يبلغُه بثٌّ جماعيٌّ (`io.to(room)`) ولو رُكِّبَ محوِّلٌ موزَّع؛ ولا يُسلَّمُ إليه شيءٌ إلّا من هنا،
   * مقبسًا مقبسًا بعدَ سؤالِ العضويّة. والنسخُ الأخرى تُبلَّغُ بالإشارةِ بينَ النسخ (`peer-signal.ts`) فتفعلُ مثلَ ذلك
   * بمقابسِها هي.
   */
  const directMembers = new Map<string, Set<IoSocket>>();
  function addDirectMember(socket: IoSocket, orderId: string): void {
    const sockets = directMembers.get(orderId) ?? new Set<IoSocket>();
    sockets.add(socket);
    directMembers.set(orderId, sockets);
  }
  function dropDirectMember(socket: IoSocket, orderId: string): void {
    const sockets = directMembers.get(orderId);
    if (sockets === undefined) return;
    sockets.delete(socket);
    if (sockets.size === 0) directMembers.delete(orderId);
  }
  function dropLostCall(socket: IoSocket, orderId: string): void {
    const sockets = lostCalls.get(orderId);
    if (sockets === undefined) return;
    sockets.delete(socket);
    if (sockets.size === 0) lostCalls.delete(orderId);
  }

  function start(): void {
    handler = (socket: IoSocket) => {
      socket.on("chat:join", async (payload: { orderId?: unknown } | undefined) => {
        const token = socket.handshake.auth?.sessionToken as string | undefined;
        if (typeof token !== "string" || token.length === 0) {
          socket.emit("chat:error", { code: "NO_SESSION" });
          return;
        }
        const session = await deps.sessions.verify(token);
        if (session === null) {
          socket.emit("chat:error", { code: "INVALID_SESSION" });
          return;
        }
        let membership: {
          readonly orderId: string;
          readonly role: OrderChatRole;
          readonly direct: boolean;
        } | null = null;
        try {
          membership = await orderChatMembership(deps, {
            telegramUserId: session.telegramUserId,
            orderId: payload?.orderId,
          });
        } catch {
          membership = null;
        }
        if (membership === null) {
          socket.emit("chat:error", { code: "CHAT_NOT_FOUND" });
          return;
        }
        const orderId = membership.orderId;
        rolesOf(socket).set(orderId, membership.role);
        (socket.data as Record<string, unknown>).telegramUserId = session.telegramUserId;
        callsOf(socket).delete(orderId);
        dropLostCall(socket, orderId);
        if (membership.direct) {
          // `WR-72` — المباشرةُ في سجلِّ النسخةِ وحدَه، لا في غرفةِ Socket.IO.
          directOf(socket).add(orderId);
          addDirectMember(socket, orderId);
        } else {
          directOf(socket).delete(orderId);
          dropDirectMember(socket, orderId);
          await socket.join(chatRoomOf(orderId));
        }
        deps.log?.("order_chat.socket_joined", { order_id: orderId });
        socket.emit("chat:joined", { orderId });
      });

      socket.on("chat:leave", async (payload: { orderId?: unknown } | undefined) => {
        if (typeof payload?.orderId === "string") {
          const orderId = payload.orderId.toLowerCase();
          const role = rolesOf(socket).get(orderId);
          if (role !== undefined && presenceOf(socket).get(orderId)?.active === true) {
            void setPresence(socket, orderId, role, false);
          }
          rolesOf(socket).delete(orderId);
          directOf(socket).delete(orderId);
          dropDirectMember(socket, orderId);
          callsOf(socket).delete(orderId);
          dropLostCall(socket, orderId);
          await socket.leave(chatRoomOf(payload.orderId));
        }
      });

      // `WR-53` — الحضور: القاعدةُ (توقيتُ الإشعار) ثمَّ الطرفُ الآخر.
      socket.on("chat:presence", (payload: unknown) => {
        const orderId = readChatOrderId(payload);
        const active = (payload as { active?: unknown } | null)?.active;
        if (orderId === null || typeof active !== "boolean") return;
        const role = rolesOf(socket).get(orderId);
        // قبلَ الانضمامِ يُهمَلُ بصمت: `chat:error` يعني عندَ العميلِ «انقطعتُ».
        if (role === undefined) return;
        void setPresence(socket, orderId, role, active);
      });

      let lastTypingAt = 0;
      socket.on("chat:typing", (payload: unknown) => {
        const orderId = readChatOrderId(payload);
        if (orderId === null) return;
        const role = rolesOf(socket).get(orderId);
        if (role === undefined) return;
        const now = Date.now();
        if (now - lastTypingAt < TYPING_RELAY_MIN_MS) return;
        lastTypingAt = now;
        const event: OrderCallEvent = { type: "typing", orderId, fromRole: role };
        relayWhenMember(socket, orderId, () => {
          relayFrom(socket, orderId, directOf(socket).has(orderId), "chat:typing", {
            orderId,
            from_role: role,
          });
          deps.onCallRelayed?.(event);
        });
      });

      socket.on("disconnect", () => {
        for (const [orderId, state] of presenceOf(socket)) {
          const role = rolesOf(socket).get(orderId);
          if (state.active && role !== undefined) void setPresence(socket, orderId, role, false);
        }
        // `WR-72` — لا يبقى للمقبسِ المنقطعِ أثرٌ في سجلّاتِ النسخة.
        for (const orderId of directOf(socket)) dropDirectMember(socket, orderId);
        for (const orderId of callsOf(socket).keys()) dropLostCall(socket, orderId);
        directOf(socket).clear();
        callsOf(socket).clear();
      });

      // `WR-52` — ترحيلُ إشارةِ WebRTC إلى الطرفِ الآخرِ في الغرفة.
      let windowStart = 0;
      let windowCount = 0;
      socket.on("call:signal", (payload: unknown) => {
        const signal = readCallSignal(payload);
        if (signal === null) {
          socket.emit("call:error", { code: "SIGNAL_INVALID" });
          return;
        }
        const role = rolesOf(socket).get(signal.orderId);
        if (role === undefined) {
          socket.emit("call:error", { code: "CHAT_NOT_JOINED" });
          return;
        }
        const now = Date.now();
        if (now - windowStart > CALL_SIGNAL_WINDOW_MS) {
          windowStart = now;
          windowCount = 0;
        }
        windowCount += 1;
        if (windowCount > CALL_SIGNAL_BURST) {
          socket.emit("call:error", { code: "SIGNAL_RATE" });
          return;
        }
        const event: OrderCallEvent = {
          type: "signal",
          orderId: signal.orderId,
          callId: signal.callId,
          fromRole: role,
          data: signal.data,
        };
        // إلى الغرفةِ عدا المرسِل، ثمَّ إلى النسخِ الأخرى.
        relayWhenMember(socket, signal.orderId, () => {
          relayFrom(
            socket,
            signal.orderId,
            directOf(socket).has(signal.orderId),
            "call:signal",
            wireCallSignal(event),
          );
          deps.onCallRelayed?.(event);
        });
      });
    };
    deps.io.on("connection", handler);
  }

  /** `WR-72` — يُخرِجُ المقبسَ من غرفةٍ سقطَ عنه حكمُها، بلا ردٍّ يُميِّزُها. */
  function evict(socket: IoSocket, orderId: string): void {
    rolesOf(socket).delete(orderId);
    presenceOf(socket).delete(orderId);
    directOf(socket).delete(orderId);
    dropDirectMember(socket, orderId);
    // مكالماتُه الباقيةُ تبقى له ليبلغَه `ended` وحدَه بعدَ الإخراج.
    if (callsOf(socket).has(orderId)) {
      const sockets = lostCalls.get(orderId) ?? new Set<IoSocket>();
      sockets.add(socket);
      lostCalls.set(orderId, sockets);
    }
    deps.log?.("order_chat.socket_evicted", { order_id: orderId });
  }

  /**
   * `WR-72` — غرفةُ الطلبِ تُرحِّلُ فورًا كما كانت. الغرفةُ المباشرةُ تسألُ القاعدةَ أوّلًا، بطابورٍ لكلِّ مقبس؛
   * وعطبُ السؤالِ إغلاقٌ (`fail-closed`): لا ترحيلَ ولا إخراج.
   */
  function relayWhenMember(
    socket: IoSocket,
    orderId: string,
    relay: () => void,
    onLost?: () => void,
  ): void {
    if (!directOf(socket).has(orderId)) {
      relay();
      return;
    }
    const data = socket.data as Record<symbol, Promise<void> | undefined>;
    const previous = data[SOCKET_QUEUE] ?? Promise.resolve();
    data[SOCKET_QUEUE] = previous.then(async () => {
      // أُخرِجَ بحدثٍ سبقَه في الطابورِ نفسِه: حكمُه ساقطٌ بلا سؤالٍ جديد.
      if (!directOf(socket).has(orderId)) {
        onLost?.();
        return;
      }
      const telegramUserId = (socket.data as Record<string, unknown>).telegramUserId;
      if (typeof telegramUserId !== "string") return;
      let member: Awaited<ReturnType<typeof orderChatMembership>> = null;
      try {
        member = await orderChatMembership(deps, { telegramUserId, orderId });
      } catch {
        deps.log?.("order_chat.relay_check_failed", { order_id: orderId });
        return;
      }
      if (member === null) {
        onLost?.();
        evict(socket, orderId);
        return;
      }
      relay();
    });
  }

  async function setPresence(
    socket: IoSocket,
    orderId: string,
    role: OrderChatRole,
    active: boolean,
  ): Promise<void> {
    const states = presenceOf(socket);
    const previous = states.get(orderId);
    const now = Date.now();
    const changed = previous?.active !== active;
    if (!changed && previous !== undefined && now - previous.writtenAt < PRESENCE_WRITE_MIN_MS) {
      return;
    }
    states.set(orderId, { active, writtenAt: now });
    const telegramUserId = (socket.data as Record<string, unknown>).telegramUserId;
    // `WR-72` — الغرفةُ المباشرة: حضورٌ لم تقبلْه القاعدةُ لا يُرحَّل (والرفضُ إخراج).
    const direct = directOf(socket).has(orderId);
    let accepted = !direct;
    if (typeof telegramUserId === "string") {
      try {
        const written = await deps.store.touchPresence({ telegramUserId, orderId, active });
        if (!written.ok) deps.log?.("order_chat.presence_failed", { order_id: orderId });
        if (direct && written.ok) accepted = true;
        if (direct && !written.ok) {
          evict(socket, orderId);
          return;
        }
      } catch {
        deps.log?.("order_chat.presence_failed", { order_id: orderId });
      }
    }
    if (!accepted) return;
    if (!changed) return;
    const event: OrderCallEvent = { type: "presence", orderId, fromRole: role, active };
    relayFrom(socket, orderId, direct, "chat:presence", { orderId, from_role: role, active });
    deps.onCallRelayed?.(event);
  }

  function stop(): void {
    if (handler !== null) {
      deps.io.off("connection", handler);
      handler = null;
    }
  }

  /**
   * `WR-72` — بثٌّ من الخادم (`relayChatChanged`/`onPosted`/`relayCallState`/النسخُ الأخرى) إلى غرفة، بلا سؤالٍ عن
   * خريطةِ الغرفِ المحلّيّة: غرفةُ الطلبِ دفعةً واحدةً كما كانت (`io.to(room)`؛ والمقبسُ المباشرُ ليسَ فيها)، والغرفةُ
   * المباشرةُ من سجلِّ هذه النسخةِ مقبسًا مقبسًا بعدَ سؤالِ الحكم. فالمحظورُ لا يرى «جديدًا» ولا «يكتب…» ولا إشارةً
   * ولا حضورًا ولا حالةَ مكالمة، ويُخرَجُ بصمت؛ إلّا `ended` لمكالمةٍ كانَ طرفًا فيها (`onLost`، ADR 0334 القرار 7).
   */
  function broadcast(
    orderId: string,
    emit: (target: { emit: IoSocket["emit"] }, socket?: IoSocket) => void,
    onLost?: (socket: IoSocket) => void,
  ): void {
    emit(deps.io.to(chatRoomOf(orderId)));
    deliverDirect(orderId, emit, onLost);
  }

  /** `WR-72` — إلى مقابسِ هذه النسخةِ في الغرفةِ المباشرة (عدا `except`)، كلٌّ بعدَ سؤالِ حكمِه وبترتيبِه. */
  function deliverDirect(
    orderId: string,
    emit: (target: { emit: IoSocket["emit"] }, socket?: IoSocket) => void,
    onLost?: (socket: IoSocket) => void,
    except?: IoSocket,
  ): void {
    for (const socket of [...(directMembers.get(orderId) ?? [])]) {
      if (socket === except) continue;
      relayWhenMember(
        socket,
        orderId,
        () => emit(socket, socket),
        onLost === undefined ? undefined : () => onLost(socket),
      );
    }
  }

  /** ترحيلٌ من مقبسٍ إلى الطرفِ الآخرِ على هذه النسخة: غرفةُ الطلبِ كما كانت، والمباشرةُ بسؤالِ كلِّ مستقبِل. */
  function relayFrom(
    socket: IoSocket,
    orderId: string,
    direct: boolean,
    name: string,
    payload: unknown,
  ): void {
    if (direct) {
      deliverDirect(orderId, (target) => target.emit(name, payload), undefined, socket);
      return;
    }
    socket.to(chatRoomOf(orderId)).emit(name, payload);
  }

  /** `WR-72` — الاستثناءُ الوحيدُ لمقبسٍ سقطَ حكمُه: `ended` لمكالمةٍ بلغَته حالتُها وهو عضو، مرّةً واحدة. */
  function endLostCall(
    socket: IoSocket,
    orderId: string,
    callId: string,
    state: string,
    wire: { orderId: string; callId: string; state: string },
  ): void {
    if (state !== "ended" || callsOf(socket).get(orderId)?.has(callId) !== true) return;
    noteCall(socket, orderId, callId, state);
    if (!callsOf(socket).has(orderId)) dropLostCall(socket, orderId);
    socket.emit("call:state", wire);
  }

  function publish(signal: OrderChatSignal): void {
    broadcast(signal.orderId, (target) =>
      target.emit("chat:update", { orderId: signal.orderId, lastSeq: signal.lastSeq }),
    );
  }

  function publishCall(event: OrderCallEvent): void {
    if (event.type === "state") {
      const wire = { orderId: event.orderId, callId: event.callId, state: event.state };
      broadcast(
        event.orderId,
        (target, socket) => {
          // المقبسُ العضوُ طرفٌ في هذه المكالمة: يُحفَظُ معرّفُها له، و`ended` يطويها.
          if (socket !== undefined) noteCall(socket, event.orderId, event.callId, event.state);
          target.emit("call:state", wire);
        },
        // `WR-72` — سقطَ حكمُ المقبس: `ended` وحدَه، ولمكالمةٍ كانَ طرفًا فيها وحدَها، ثمَّ الإخراج.
        (socket) => endLostCall(socket, event.orderId, event.callId, event.state, wire),
      );
      // والمُخرَجونَ قبلَ هذا الحدثِ (خارجَ الغرفة): `ended` لمكالمتِهم وحدَه.
      if (event.state === "ended") {
        for (const socket of [...(lostCalls.get(event.orderId) ?? [])]) {
          if (socket.disconnected) {
            dropLostCall(socket, event.orderId);
            continue;
          }
          endLostCall(socket, event.orderId, event.callId, event.state, wire);
        }
      }
    } else if (event.type === "presence") {
      broadcast(event.orderId, (target) =>
        target.emit("chat:presence", {
          orderId: event.orderId,
          from_role: event.fromRole,
          active: event.active,
        }),
      );
    } else if (event.type === "typing") {
      broadcast(event.orderId, (target) =>
        target.emit("chat:typing", { orderId: event.orderId, from_role: event.fromRole }),
      );
    } else {
      broadcast(event.orderId, (target) => target.emit("call:signal", wireCallSignal(event)));
    }
  }

  function publishCards(orderId: string): void {
    deliverDirect(orderId, (target) => target.emit("cards:changed", { orderId }));
  }

  return { start, stop, publish, publishCall, publishCards };
}

function wireCallSignal(event: Extract<OrderCallEvent, { type: "signal" }>) {
  return {
    orderId: event.orderId,
    callId: event.callId,
    from_role: event.fromRole,
    data: event.data,
  };
}

const SOCKET_ROLES = Symbol("orderChatRoles");
const SOCKET_PRESENCE = Symbol("orderChatPresence");
const SOCKET_DIRECT = Symbol("orderChatDirect");
const SOCKET_QUEUE = Symbol("orderChatDirectQueue");

/** `WR-72` — مكالماتُ الغرفِ المباشرةِ التي بلغَت هذا المقبسَ حالتُها وهو عضو: وحدَها يصلُه `ended` بعدَ سقوطِ حكمِه. */
const SOCKET_CALLS = Symbol("orderChatDirectCalls");
function callsOf(socket: IoSocket): Map<string, Set<string>> {
  const data = socket.data as Record<symbol, Map<string, Set<string>> | undefined>;
  let calls = data[SOCKET_CALLS];
  if (calls === undefined) {
    calls = new Map();
    data[SOCKET_CALLS] = calls;
  }
  return calls;
}
function noteCall(socket: IoSocket, orderId: string, callId: string, state: string): void {
  if (!directOf(socket).has(orderId) && state !== "ended") return;
  const calls = callsOf(socket);
  const ids = calls.get(orderId) ?? new Set<string>();
  if (state === "ended") ids.delete(callId);
  else ids.add(callId);
  if (ids.size === 0) calls.delete(orderId);
  else calls.set(orderId, ids);
}

/** `WR-72` — الغرفُ المباشرةُ التي انضمَّ إليها هذا المقبس (من حكمِ القاعدةِ عندَ الانضمام). */
function directOf(socket: IoSocket): Set<string> {
  const data = socket.data as Record<symbol, Set<string> | undefined>;
  let rooms = data[SOCKET_DIRECT];
  if (rooms === undefined) {
    rooms = new Set();
    data[SOCKET_DIRECT] = rooms;
  }
  return rooms;
}

interface PresenceState {
  readonly active: boolean;
  readonly writtenAt: number;
}

/** `WR-53` — آخرُ حضورٍ كتبَه هذا المقبسُ لكلِّ غرفة. */
function presenceOf(socket: IoSocket): Map<string, PresenceState> {
  const data = socket.data as Record<symbol, Map<string, PresenceState> | undefined>;
  let states = data[SOCKET_PRESENCE];
  if (states === undefined) {
    states = new Map();
    data[SOCKET_PRESENCE] = states;
  }
  return states;
}

/** أدوارُ هذا المقبسِ في الغرفِ التي انضمَّ إليها — تُحفَظُ عندَ الانضمامِ من حكمِ القاعدة. */
function rolesOf(socket: IoSocket): Map<string, OrderChatRole> {
  const data = socket.data as Record<symbol, Map<string, OrderChatRole> | undefined>;
  let roles = data[SOCKET_ROLES];
  if (roles === undefined) {
    roles = new Map();
    data[SOCKET_ROLES] = roles;
  }
  return roles;
}
