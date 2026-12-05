/**
 * الغرض: `WR-04` — عميلُ محادثةِ الطلبِ في Mini App: يسترجعُ «ما بعدَ آخرِ
 *   تسلسلٍ»، ويُرسِلُ بمعرّفٍ ثابتٍ يمنعُ التكرارَ عندَ الإعادة، ويدمجُ بلا تكرار.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * الحاكم: `docs/adr/0263-order-chat-in-miniapp.md`.
 *
 * ## الحقيقةُ في الخادم
 *
 * القناةُ الآنيّةُ إشارةٌ «جديدٌ في الغرفة» فقط؛ والرسائلُ تُقرأُ دائماً من
 * `GET /v1/orders/:id/chat?after=<seq>`. فالانقطاعُ لا يُفقِدُ شيئاً: العودةُ
 * تسترجعُ ما فاتَ بالتسلسل، والدمجُ بمعرّفِ الرسالةِ يمنعُ التكرار.
 *
 * ولا شيءَ يُحفَظُ في `localStorage` ولا `sessionStorage`: الخروجُ والعودةُ
 * يقرآنِ من الخادمِ نفسِه، فالسجلُّ لا يعيشُ في الجهاز.
 */

import { ApiError, ApiNetworkError, apiFetch } from "../../api/client.ts";
import { createDirectMediaLocal } from "./direct-media-local.ts";

export type ChatRole = "rider" | "driver";

export type ChatMessageKind =
  | "text"
  | "location"
  | "image"
  | "voice"
  | "video"
  | "call"
  /** `WR-53` — رسالةٌ حذفَها مرسِلُها لدى الجميع: لا نصَّ ولا مرفق. */
  | "deleted";

/** `WR-53` (ADR 0315) — اقتباسُ الرسالةِ المردودِ عليها كما يعرضُه الخادم. */
export interface ChatReplyRef {
  readonly seq: number;
  readonly mine: boolean;
  readonly kind: ChatMessageKind;
  readonly body: string;
}

/** `WR-52` — أنواعُ الوسائطِ ذاتِ الملفّ. */
export type ChatMediaKind = "image" | "voice" | "video";

function isMediaKind(value: unknown): value is ChatMediaKind {
  return value === "image" || value === "voice" || value === "video";
}

/**
 * `WR-34` (ADR 0305) — سجلُّ ملفِّ الوسيط: لا رابطَ فيه. الرابطُ الموقَّعُ القصيرُ يُطلَبُ
 * لكلِّ ملفٍّ عندَ عرضِه أو تشغيلِه (`ChatApi.attachmentUrl`).
 */
export interface ChatAttachment {
  readonly id: string;
  readonly kind: ChatMediaKind;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly durationMs: number | null;
  /** `false` ⇒ انتهت مدّةُ الاحتفاظِ وحُذفَ الملف. */
  readonly available: boolean;
}

/** `WR-34` — حدودُ الوسائطِ كما أعلنَها الخادم؛ `enabled: false` ⇒ لا أزرارَ وسائط. */
export interface ChatMediaCapability {
  readonly enabled: boolean;
  readonly imageMaxBytes: number;
  readonly voiceMaxBytes: number;
  readonly voiceMaxMs: number;
  /** `WR-52` — الفيديو (غيابُها من خادمٍ أقدمَ ⇒ صفر ⇒ لا زرَّ فيديو). */
  readonly videoMaxBytes: number;
  readonly videoMaxMs: number;
}

export const MEDIA_DISABLED: ChatMediaCapability = Object.freeze({
  enabled: false,
  imageMaxBytes: 0,
  voiceMaxBytes: 0,
  voiceMaxMs: 0,
  videoMaxBytes: 0,
  videoMaxMs: 0,
});

/** `WR-04` — نقطةٌ واحدةٌ اختارَ المستخدمُ إرسالَها. */
export interface ChatLocation {
  readonly lat: number;
  readonly lng: number;
  readonly accuracyM: number | null;
  readonly label: string | null;
  /** رابطُ فتحِ النقطةِ في الخرائطِ كما بناه الخادم — لا يُركَّبُ هنا (`F1-10`). */
  readonly mapsUrl?: string | null;
}

/** ترجمةُ رسالةِ الطرفِ الآخرِ إلى لغةِ القارئ — والأصلُ في `body`. */
export interface ChatTranslation {
  readonly text: string;
  readonly from: string;
  readonly to: string;
}

export interface ChatMessage {
  readonly id: string;
  readonly seq: number;
  readonly senderRole: ChatRole;
  readonly mine: boolean;
  readonly clientMessageId: string | null;
  readonly body: string;
  readonly createdAt: string;
  readonly kind: ChatMessageKind;
  readonly location: ChatLocation | null;
  readonly translation: ChatTranslation | null;
  /** `WR-34` — للصورةِ والصوتِ وحدَهما؛ غيابُه ⇒ لا مرفق. */
  readonly attachment?: ChatAttachment | null;
  /** `WR-53` — الرسالةُ المردودُ عليها. */
  readonly replyTo?: ChatReplyRef | null;
}

export interface ChatSnapshot {
  readonly orderId: string;
  readonly service: "transport" | "delivery";
  readonly status: string;
  readonly writable: boolean;
  /** `WR-05` — سياسةُ المبلغِ ومبلغُه؛ `null` ⇒ لا يُعرَضُ سطرُ السعر. */
  readonly offerMode: "fixed" | "suggested" | "open" | null;
  readonly offerSar: number | null;
  readonly myRole: ChatRole;
  readonly counterpartFirstName: string | null;
  readonly messages: readonly ChatMessage[];
  readonly lastSeq: number;
  readonly myLastReadSeq: number;
  readonly counterpartLastReadSeq: number;
  readonly unread: number;
  /** `WR-04` (ADR 0277) — الرسائلُ تُترجَمُ آليًّا عبرَ خدمةٍ خارجيّة؛ منه يُعرَضُ الإفصاح. */
  readonly translationActive: boolean;
  /** `WR-34` — في الخادمِ رسائلُ أقدمُ ممّا حُمِّل. */
  readonly hasOlder: boolean;
  readonly media: ChatMediaCapability;
  /** `WR-52` — زرُّ الاتّصالِ يظهرُ حينَ يفتحُه الخادم. */
  readonly callsEnabled: boolean;
  /** `WR-53` — الطرفُ الآخرُ فاتحٌ المحادثةَ الآن. */
  readonly counterpartActive: boolean;
  /** `WR-53` — نافذةُ «الحذفِ لدى الجميع» بالثواني؛ صفرٌ ⇒ لا حذف. */
  readonly deleteWindowSeconds: number;
  /**
   * `WR-55` (ADR 0317) — حالُ المحادثةِ المباشرةِ كما حكمَتها القاعدة (الإذنُ وسببُه والإعدادات).
   * `null` في محادثةِ الطلب.
   */
  readonly direct: DirectThreadView | null;
}

/** `WR-55` — لماذا لا يكتبُ هذا الطرفُ الآن (من القاعدة). */
export type DirectLockReason = "wait_rider" | "rider_restricted" | "driver_unavailable";

/** `WR-55` — حالُ العلاقةِ بعينِ قارئِها (`direct_thread_state_json`). */
export interface DirectThreadView {
  readonly threadId: string;
  readonly myRole: ChatRole;
  readonly writable: boolean;
  readonly reason: DirectLockReason | null;
  readonly favorite: boolean;
  readonly started: boolean;
  readonly driverAvailable: boolean;
  readonly riderAllowsDriverAnytime: boolean;
  readonly onTheWayUntil: string | null;
  readonly driverAcceptsOffline: boolean;
  readonly driverCanWriteUntil: string | null;
  readonly unread: number;
  readonly lastSeq: number;
  readonly lastMessageAt: string | null;
}

const DIRECT_REASONS: readonly DirectLockReason[] = [
  "wait_rider",
  "rider_restricted",
  "driver_unavailable",
];

/** `WR-55` — يقرأُ حالَ العلاقةِ من الخادم؛ شكلٌ غريبٌ ⇒ `null` (لا تخمين). */
export function parseDirectThread(value: unknown): DirectThreadView | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const role = v.my_role;
  if (typeof v.thread_id !== "string" || (role !== "rider" && role !== "driver")) return null;
  const reason =
    typeof v.reason === "string" && (DIRECT_REASONS as readonly string[]).includes(v.reason)
      ? (v.reason as DirectLockReason)
      : null;
  const text = (x: unknown) => (typeof x === "string" && x.length > 0 ? x : null);
  return {
    threadId: v.thread_id,
    myRole: role,
    writable: v.writable === true,
    reason,
    favorite: v.favorite === true,
    started: v.started === true,
    driverAvailable: v.driver_available === true,
    riderAllowsDriverAnytime: v.rider_allows_driver_anytime === true,
    onTheWayUntil: text(v.on_the_way_until),
    driverAcceptsOffline: v.driver_accepts_offline === true,
    driverCanWriteUntil: text(v.driver_can_write_until),
    unread: finite(v.unread) ?? 0,
    lastSeq: finite(v.last_seq) ?? 0,
    lastMessageAt: text(v.last_message_at),
  };
}

/** `WR-34` — وسيطٌ محلّيٌّ ينتظرُ الرفع: البايتاتُ في الذاكرةِ وحدَها (لا تخزينَ في الجهاز). */
export interface PendingMedia {
  readonly kind: ChatMediaKind;
  readonly blob: Blob;
  /** `blob:` للمعاينةِ والتشغيلِ قبلَ التأكيد — يُحرَّرُ عندَ إسقاطِ المعلَّق. */
  readonly previewUrl: string | null;
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
}

export type ChatMediaFailure = "too_large" | "unsupported" | "quota" | "disabled" | "other";

/** رسالةٌ أرسلَها المستخدمُ ولم يؤكِّدْها الخادمُ بعدُ — بمعرّفِها الثابت. */
export interface PendingMessage {
  readonly clientMessageId: string;
  readonly body: string;
  readonly state: "sending" | "failed";
  /** غيابُهما ⇒ نصّ. */
  readonly kind?: ChatMessageKind;
  readonly location?: ChatLocation;
  readonly media?: PendingMedia;
  /** `WR-34` — سببُ رفضٍ نهائيٍّ لا تُصلِحُه الإعادة (حجمٌ أو نوعٌ أو حصّة). */
  readonly mediaFailure?: ChatMediaFailure;
  /** `WR-53` — ردٌّ على رسالةٍ (للنصِّ وحدَه). */
  readonly replyTo?: ChatReplyRef;
}

/** ما يُرسَلُ للخادم: نصٌّ أو نقطةُ موقع. */
export type ChatOutgoing =
  | { readonly kind: "text"; readonly text: string; readonly replyToSeq?: number }
  | { readonly kind: "location"; readonly location: ChatLocation };

interface WireMessage {
  readonly id: string;
  readonly seq: number;
  readonly sender_role: ChatRole;
  readonly mine: boolean;
  readonly client_message_id: string | null;
  readonly body: string;
  readonly created_at: string;
  readonly kind?: ChatMessageKind;
  readonly location?: {
    readonly lat: number;
    readonly lng: number;
    readonly accuracy_m: number | null;
    readonly label: string | null;
    readonly maps_url?: string | null;
  } | null;
  readonly translation?: ChatTranslation | null;
  readonly attachment?: {
    readonly id: string;
    readonly kind: ChatMediaKind;
    readonly mime_type: string;
    readonly byte_size: number;
    readonly width: number | null;
    readonly height: number | null;
    readonly duration_ms: number | null;
    readonly available: boolean;
  } | null;
  readonly reply_to?: {
    readonly seq: number;
    readonly mine: boolean;
    readonly kind: ChatMessageKind;
    readonly body: string;
  } | null;
}

interface WireThread {
  readonly ok: true;
  readonly order: {
    readonly id: string;
    readonly service: "transport" | "delivery";
    readonly status: string;
    readonly writable: boolean;
    readonly offer_mode?: "fixed" | "suggested" | "open" | null;
    readonly offer_sar?: number | null;
  };
  readonly my_role: ChatRole;
  readonly counterpart: {
    readonly role: ChatRole;
    readonly first_name: string | null;
    readonly active?: boolean;
  };
  readonly messages: readonly WireMessage[];
  readonly last_seq: number;
  readonly my_last_read_seq: number;
  readonly counterpart_last_read_seq: number;
  readonly unread: number;
  readonly translation_active?: boolean;
  readonly has_older?: boolean;
  readonly media?: {
    readonly enabled: boolean;
    readonly image_max_bytes: number;
    readonly voice_max_bytes: number;
    readonly voice_max_ms: number;
    readonly video_max_bytes?: number;
    readonly video_max_ms?: number;
  };
  readonly calls?: { readonly enabled: boolean };
  readonly deleted_seqs?: readonly number[];
  readonly delete_window_seconds?: number;
  /** `WR-55` — المحادثةُ المباشرةُ وحدَها. */
  readonly direct?: unknown;
}

export type { WireMessage as ChatWireMessage, WireThread as ChatWireThread };

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function fromWireMessage(m: WireMessage): ChatMessage {
  const lat = finite(m.location?.lat);
  const lng = finite(m.location?.lng);
  const location: ChatLocation | null =
    m.kind === "location" && lat !== null && lng !== null
      ? {
          lat,
          lng,
          accuracyM: finite(m.location?.accuracy_m),
          label: typeof m.location?.label === "string" ? m.location.label : null,
          mapsUrl:
            typeof m.location?.maps_url === "string" && m.location.maps_url.startsWith("https://")
              ? m.location.maps_url
              : null,
        }
      : null;
  const translation =
    m.translation !== undefined &&
    m.translation !== null &&
    typeof m.translation.text === "string" &&
    m.translation.text.trim().length > 0
      ? m.translation
      : null;
  const wireAttachment = m.attachment;
  const attachment: ChatAttachment | null =
    isMediaKind(m.kind) &&
    wireAttachment !== undefined &&
    wireAttachment !== null &&
    typeof wireAttachment.id === "string" &&
    wireAttachment.kind === m.kind
      ? {
          id: wireAttachment.id,
          kind: wireAttachment.kind,
          mimeType: wireAttachment.mime_type,
          byteSize: finite(wireAttachment.byte_size) ?? 0,
          width: finite(wireAttachment.width),
          height: finite(wireAttachment.height),
          durationMs: finite(wireAttachment.duration_ms),
          available: wireAttachment.available === true,
        }
      : null;
  // `WR-34`: وسيطٌ بلا سجلِّ مرفقٍ يبقى بنوعِه ويُعرَضُ «غيرَ متاح» — لا نصًّا رمزيًّا.
  const kind: ChatMessageKind =
    m.kind === "deleted"
      ? "deleted"
      : isMediaKind(m.kind) || m.kind === "call"
        ? m.kind
        : location === null
          ? "text"
          : "location";
  const wireReply = m.reply_to;
  const replyTo: ChatReplyRef | null =
    kind !== "deleted" &&
    wireReply !== undefined &&
    wireReply !== null &&
    finite(wireReply.seq) !== null &&
    typeof wireReply.body === "string"
      ? {
          seq: wireReply.seq,
          mine: wireReply.mine === true,
          kind: wireReply.kind,
          body: wireReply.body,
        }
      : null;
  return {
    id: m.id,
    seq: m.seq,
    senderRole: m.sender_role,
    mine: m.mine,
    clientMessageId: m.client_message_id,
    body: kind === "deleted" ? "" : m.body,
    createdAt: m.created_at,
    // نوعٌ مجهولٌ أو موقعٌ بلا إحداثيّاتٍ صالحة يُعرَضُ نصًّا: لا بطاقةَ موقعٍ بلا موقع.
    kind,
    location,
    // الوسائطُ لا تُترجَم (ADR 0305): لا ترجمةَ تُعرَضُ على غيرِ النصّ.
    translation: kind === "text" ? translation : null,
    attachment: kind === "deleted" ? null : attachment,
    replyTo,
  };
}

/** `WR-53` — رسالةٌ صارت «محذوفة»: يُمحى نصُّها ومرفقُها وموقعُها، ويبقى مكانُها وتسلسلُها. */
export function asDeleted(m: ChatMessage): ChatMessage {
  return {
    ...m,
    kind: "deleted",
    body: "",
    location: null,
    translation: null,
    attachment: null,
    replyTo: null,
  };
}

/** يُطبِّقُ قائمةَ المحذوفاتِ على ما حُمِّلَ قبلاً — والاقتباساتُ التي تشيرُ إليها تصيرُ «محذوفة». */
export function applyDeletedSeqs(
  messages: readonly ChatMessage[],
  deletedSeqs: readonly number[],
): readonly ChatMessage[] {
  if (deletedSeqs.length === 0) return messages;
  const gone = new Set(deletedSeqs);
  let changed = false;
  const next = messages.map((m) => {
    if (gone.has(m.seq) && m.kind !== "deleted") {
      changed = true;
      return asDeleted(m);
    }
    if (m.replyTo && gone.has(m.replyTo.seq) && m.replyTo.kind !== "deleted") {
      changed = true;
      return { ...m, replyTo: { ...m.replyTo, kind: "deleted" as const, body: "" } };
    }
    return m;
  });
  return changed ? next : messages;
}

export interface ChatAttachmentLink {
  readonly url: string;
  readonly expiresAt: string;
  readonly mimeType: string;
}

export interface ChatApi {
  readonly fetchAfter: (orderId: string, afterSeq: number) => Promise<WireThread>;
  readonly send: (
    orderId: string,
    clientMessageId: string,
    outgoing: ChatOutgoing,
  ) => Promise<{ readonly status: "added" | "duplicate"; readonly message: WireMessage }>;
  readonly markRead: (orderId: string, seq: number) => Promise<unknown>;
  /** `WR-34` — آخرُ صفحةٍ (الفتحُ الأوّل). غيابُها ⇒ `fetchAfter(…, 0)` كما كان. */
  readonly fetchTail?: (orderId: string) => Promise<WireThread>;
  /** `WR-34` — صفحةُ الأقدمِ قبلَ تسلسلٍ معلوم. */
  readonly fetchBefore?: (orderId: string, beforeSeq: number) => Promise<WireThread>;
  /** `WR-34` — رفعُ وسيطٍ بمعرّفِه الثابت: الإعادةُ بالمعرّفِ نفسِه لا تُكرِّرُ رسالة. */
  readonly uploadMedia?: (
    orderId: string,
    clientMessageId: string,
    media: {
      readonly kind: ChatMediaKind;
      readonly blob: Blob;
      readonly durationMs: number | null;
    },
  ) => Promise<{ readonly status: "added" | "duplicate"; readonly message: WireMessage }>;
  /** `WR-34` — رابطٌ موقَّعٌ قصيرٌ لملفٍّ من هذه المحادثة. */
  readonly attachmentUrl?: (orderId: string, attachmentId: string) => Promise<ChatAttachmentLink>;
  /** `WR-53` — حذفُ رسالتي لدى الجميع. */
  readonly deleteMessage?: (
    orderId: string,
    messageId: string,
  ) => Promise<{ readonly status: "deleted" | "duplicate"; readonly seq: number }>;
}

/**
 * `WR-55` (ADR 0317) — منفذُ المحادثةِ على بادئةٍ: الطلبُ (`/v1/orders`) أو المباشرة (`/v1/direct`).
 * المعالجاتُ في الخادمِ واحدة، والفرقُ مخزنٌ ودوالّ.
 */
function chatApiAt(prefix: string): ChatApi {
  return {
    fetchAfter: (orderId, afterSeq) =>
      apiFetch<WireThread>(`${prefix}/${orderId}/chat?after=${String(afterSeq)}`, {
        method: "GET",
      }),
    send: (orderId, clientMessageId, outgoing) =>
      apiFetch(`${prefix}/${orderId}/chat/messages`, {
        method: "POST",
        body:
          outgoing.kind === "location"
            ? { clientMessageId, kind: "location", location: outgoing.location }
            : outgoing.replyToSeq === undefined
              ? { clientMessageId, text: outgoing.text }
              : { clientMessageId, text: outgoing.text, replyToSeq: outgoing.replyToSeq },
      }),
    markRead: (orderId, seq) =>
      apiFetch(`${prefix}/${orderId}/chat/read`, { method: "POST", body: { seq } }),
    fetchTail: (orderId) =>
      apiFetch<WireThread>(`${prefix}/${orderId}/chat?tail=1`, { method: "GET" }),
    fetchBefore: (orderId, beforeSeq) =>
      apiFetch<WireThread>(`${prefix}/${orderId}/chat?before=${String(beforeSeq)}`, {
        method: "GET",
      }),
    uploadMedia: (orderId, clientMessageId, media) => {
      const query = new URLSearchParams({ kind: media.kind, client_message_id: clientMessageId });
      if (media.durationMs !== null) query.set("duration_ms", String(Math.round(media.durationMs)));
      return apiFetch(`${prefix}/${orderId}/chat/media?${query.toString()}`, {
        method: "POST",
        rawBody: {
          data: media.blob,
          contentType: media.blob.type.length > 0 ? media.blob.type : "application/octet-stream",
        },
      });
    },
    attachmentUrl: async (orderId, attachmentId) => {
      const wire = await apiFetch<{ url: string; expires_at: string; mime_type: string }>(
        `${prefix}/${orderId}/chat/attachments/${attachmentId}`,
        { method: "GET" },
      );
      return { url: wire.url, expiresAt: wire.expires_at, mimeType: wire.mime_type };
    },
    deleteMessage: (orderId, messageId) =>
      apiFetch(`${prefix}/${orderId}/chat/messages/${messageId}`, { method: "DELETE" }),
  };
}

export const productionChatApi: ChatApi = chatApiAt("/v1/orders");

/**
 * `WR-55` — المحادثةُ المباشرة: نصٌّ وموقعٌ وردٌّ وحذف. `WR-73` (ADR 0335): وصورٌ وصوتٌ وفيديو
 * قصير — المساراتُ `/v1/direct/*` نفسُها بمخزنٍ ودلوٍ منفصلَين، والبايتاتُ تُجلَبُ بالجلسةِ من
 * البوّابة ويُعادُ تفويضُها عندَ كلِّ طلب، ثمّ تُعرَضُ من نسخةٍ محلّيّة. ظهورُ الأزرارِ يتبعُ `snapshot.media` من الخادم، لا هذا المنفذ.
 */
const directChatBase = chatApiAt("/v1/direct");
/**
 * `WR-73` (ADR 0335، الخيار «أ»): البايتاتُ بالجلسة ثمّ نسخةٌ محلّيّة — الرابطُ وحدَه لا يفتحُ شيئًا.
 * محادثةُ الطلبِ (`productionChatApi`) لا تمرُّ هنا.
 */
const directMediaLocal = createDirectMediaLocal({
  fetchLink: async (orderId, attachmentId) => {
    const wire = await apiFetch<{ url: string; expires_at: string; mime_type: string }>(
      `/v1/direct/${orderId}/chat/attachments/${attachmentId}`,
      { method: "GET" },
    );
    return { url: wire.url, mimeType: wire.mime_type };
  },
  fetchBytes: (path) => apiFetch<Blob>(path, { method: "GET", responseType: "blob" }),
});
export const directChatApi: ChatApi = {
  fetchAfter: directChatBase.fetchAfter,
  send: directChatBase.send,
  markRead: directChatBase.markRead,
  ...(directChatBase.fetchTail === undefined ? {} : { fetchTail: directChatBase.fetchTail }),
  ...(directChatBase.fetchBefore === undefined ? {} : { fetchBefore: directChatBase.fetchBefore }),
  ...(directChatBase.uploadMedia === undefined ? {} : { uploadMedia: directChatBase.uploadMedia }),
  attachmentUrl: directMediaLocal.attachmentUrl,
  ...(directChatBase.deleteMessage === undefined
    ? {}
    : { deleteMessage: directChatBase.deleteMessage }),
};

/** `WR-34` — سببُ رفضِ الوسيطِ من رمزِ الخادم؛ `null` ⇒ عطلٌ عابرٌ تُصلِحُه الإعادة. */
export function mediaFailureOf(error: unknown): ChatMediaFailure | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "MEDIA_TOO_LARGE" || error.status === 413) return "too_large";
  if (error.code === "MEDIA_TYPE_UNSUPPORTED" || error.code === "MEDIA_INVALID")
    return "unsupported";
  if (error.code === "MEDIA_DURATION_INVALID") return "unsupported";
  if (error.code === "MEDIA_QUOTA") return "quota";
  if (error.code === "MEDIA_DISABLED") return "disabled";
  if (error.status >= 500 || error.status === 401) return null;
  if (error.status === 409) return null;
  return "other";
}

/**
 * دمجُ دفعةٍ جديدةٍ في القائمةِ القائمة — بمعرّفِ الرسالةِ لا بموضعِها،
 * فالإشارةُ المكرَّرةُ أو الاسترجاعُ المتداخلُ لا يُكرِّرانِ سطراً.
 */
export function mergeMessages(
  current: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
): readonly ChatMessage[] {
  if (incoming.length === 0) return current;
  const byId = new Map<string, ChatMessage>();
  for (const m of current) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** المُعلَّقةُ التي وصلَ تأكيدُها في القائمةِ تُسقَطُ — فلا تظهرُ الرسالةُ مرّتين. */
export function settlePending(
  pending: readonly PendingMessage[],
  messages: readonly ChatMessage[],
): readonly PendingMessage[] {
  const confirmed = new Set(
    messages.filter((m) => m.mine && m.clientMessageId !== null).map((m) => m.clientMessageId),
  );
  return pending.filter((p) => !confirmed.has(p.clientMessageId));
}

export function applyThread(previous: ChatSnapshot | null, wire: WireThread): ChatSnapshot {
  const incoming = wire.messages.map(fromWireMessage);
  const deletedSeqs = Array.isArray(wire.deleted_seqs)
    ? wire.deleted_seqs.filter((n): n is number => finite(n) !== null)
    : [];
  const messages = applyDeletedSeqs(mergeMessages(previous?.messages ?? [], incoming), deletedSeqs);
  return {
    orderId: wire.order.id,
    service: wire.order.service,
    status: wire.order.status,
    writable: wire.order.writable,
    offerMode: wire.order.offer_mode ?? null,
    offerSar: typeof wire.order.offer_sar === "number" ? wire.order.offer_sar : null,
    myRole: wire.my_role,
    counterpartFirstName: wire.counterpart.first_name,
    messages,
    lastSeq: Math.max(previous?.lastSeq ?? 0, wire.last_seq),
    myLastReadSeq: wire.my_last_read_seq,
    counterpartLastReadSeq: wire.counterpart_last_read_seq,
    unread: wire.unread,
    translationActive: wire.translation_active === true,
    hasOlder: previous?.hasOlder ?? wire.has_older === true,
    media:
      wire.media === undefined
        ? (previous?.media ?? MEDIA_DISABLED)
        : {
            enabled: wire.media.enabled === true,
            imageMaxBytes: finite(wire.media.image_max_bytes) ?? 0,
            voiceMaxBytes: finite(wire.media.voice_max_bytes) ?? 0,
            voiceMaxMs: finite(wire.media.voice_max_ms) ?? 0,
            videoMaxBytes: finite(wire.media.video_max_bytes) ?? 0,
            videoMaxMs: finite(wire.media.video_max_ms) ?? 0,
          },
    callsEnabled:
      wire.calls === undefined ? (previous?.callsEnabled ?? false) : wire.calls.enabled === true,
    counterpartActive: wire.counterpart.active === true,
    deleteWindowSeconds: finite(wire.delete_window_seconds) ?? previous?.deleteWindowSeconds ?? 0,
    direct: parseDirectThread(wire.direct) ?? previous?.direct ?? null,
  };
}

/**
 * `WR-34` — صفحةٌ من الذيلِ أو من الأقدم: هيَ وحدَها تقولُ إن كانَ قبلَها شيء. (الاسترجاعُ
 * التزايديُّ لا يعرفُ الأقدمَ فلا يُغيِّرُ `hasOlder`.)
 */
export function applyHistoryPage(previous: ChatSnapshot | null, wire: WireThread): ChatSnapshot {
  const next = applyThread(previous, wire);
  return { ...next, hasOlder: wire.has_older === true };
}

export type ChatFailure = "not_found" | "closed" | "session" | "network" | "rejected";

export function chatFailureOf(error: unknown): ChatFailure {
  if (error instanceof ApiNetworkError) return "network";
  if (error instanceof ApiError) {
    if (error.status === 401) return "session";
    if (error.status === 404) return "not_found";
    if (error.status === 409) return "closed";
    if (error.status >= 500) return "network";
    return "rejected";
  }
  return "network";
}

/**
 * معرّفُ عميلٍ لكلِّ رسالةٍ — يُولَّدُ مرّةً ويُعادُ استعمالُه في كلِّ إعادة. وهوَ
 * **مفتاحُ لاتكرارٍ** كـ`newIdempotencyKey` في `search-view.ts` (`ADR 0043` يُجيزُه
 * للعميلِ)، لا معرّفُ طلبٍ: ذاكَ يولّدُه الخادمُ وحدَه.
 */
export function newClientMessageId(): string {
  const source = globalThis.crypto;
  return source.randomUUID();
}

// ── `WR-52` (ADR 0314) — مكالمةُ الصوت ────────────────────────────────────────

export type CallState = "ringing" | "active" | "ended";
export type CallOutcome = "completed" | "missed" | "declined" | "failed";
export type CallEndReason = "hangup" | "decline" | "cancel" | "timeout" | "failed";

export interface CallView {
  readonly id: string;
  readonly state: CallState;
  readonly outcome: CallOutcome | null;
  readonly callerRole: ChatRole;
  readonly outgoing: boolean;
  readonly createdAt: string;
  readonly answeredAt: string | null;
  readonly ringSeconds: number;
}

export interface CallIceServer {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

export interface CallSession {
  readonly status: "started" | "incoming" | "active";
  readonly call: CallView;
  readonly iceServers: readonly CallIceServer[];
}

interface WireCall {
  readonly id: string;
  readonly state: CallState;
  readonly outcome: CallOutcome | null;
  readonly caller_role: ChatRole;
  readonly outgoing: boolean;
  readonly created_at: string;
  readonly answered_at: string | null;
  readonly ring_seconds: number;
}

export function fromWireCall(wire: WireCall): CallView {
  return {
    id: wire.id,
    state: wire.state,
    outcome: wire.outcome,
    callerRole: wire.caller_role,
    outgoing: wire.outgoing === true,
    createdAt: wire.created_at,
    answeredAt: wire.answered_at,
    // المهلةُ من الخادمِ وحدَه (`order_call_ring_seconds`)؛ غيابُها ⇒ 0 فلا مؤقّتَ محلّيّاً
    // ويبقى الانتهاءُ الكسولُ في الخادمِ حكماً.
    ringSeconds: finite(wire.ring_seconds) ?? 0,
  };
}

interface WireCallSession {
  readonly status: "started" | "incoming" | "active";
  readonly call: WireCall;
  readonly ice_servers: readonly CallIceServer[];
}

function fromWireSession(wire: WireCallSession): CallSession {
  return {
    status: wire.status,
    call: fromWireCall(wire.call),
    iceServers: Array.isArray(wire.ice_servers) ? wire.ice_servers : [],
  };
}

export interface CallApi {
  readonly current: (orderId: string) => Promise<CallView | null>;
  readonly start: (orderId: string) => Promise<CallSession>;
  readonly answer: (orderId: string, callId: string) => Promise<CallSession>;
  readonly end: (orderId: string, callId: string, reason: CallEndReason) => Promise<CallView>;
}

function callApiAt(prefix: string): CallApi {
  return {
    current: async (orderId) => {
      const wire = await apiFetch<{ call: WireCall | null }>(`${prefix}/${orderId}/call`, {
        method: "GET",
      });
      return wire.call === null ? null : fromWireCall(wire.call);
    },
    start: async (orderId) =>
      fromWireSession(
        await apiFetch<WireCallSession>(`${prefix}/${orderId}/call`, { method: "POST", body: {} }),
      ),
    answer: async (orderId, callId) =>
      fromWireSession(
        await apiFetch<WireCallSession>(`${prefix}/${orderId}/call/${callId}/answer`, {
          method: "POST",
          body: {},
        }),
      ),
    end: async (orderId, callId, reason) => {
      const wire = await apiFetch<{ call: WireCall }>(`${prefix}/${orderId}/call/${callId}/end`, {
        method: "POST",
        body: { reason },
      });
      return fromWireCall(wire.call);
    },
  };
}

export const productionCallApi: CallApi = callApiAt("/v1/orders");
/** `WR-55` — مكالمةُ المحادثةِ المباشرة: الحكمُ نفسُه بمفاتيحِ العلاقة. */
export const directCallApi: CallApi = callApiAt("/v1/direct");

export type CallFailure = "busy" | "relay" | "disabled" | "closed" | "network";

export function callFailureOf(error: unknown): CallFailure {
  if (error instanceof ApiError) {
    if (error.code === "CALL_BUSY") return "busy";
    if (error.code === "CALL_RELAY_UNAVAILABLE") return "relay";
    if (error.code === "CALLS_DISABLED") return "disabled";
    if (error.code === "CHAT_CLOSED" || error.status === 409 || error.status === 404)
      return "closed";
  }
  return "network";
}

/**
 * سطرُ المكالمةِ في المحادثة — `body` يكتبُه الخادم: `📞 m:ss` (تمّت) · `📞 ✕` (فائتة) ·
 * `📞 ⊘` (مرفوضة) · `📞 !` (تعذّرت).
 */
export function callLineOf(body: string): {
  readonly outcome: CallOutcome;
  readonly duration: string | null;
} {
  const rest = body.replace(/^📞\s*/u, "").trim();
  if (/^\d+:\d{2}$/.test(rest)) return { outcome: "completed", duration: rest };
  if (rest === "✕") return { outcome: "missed", duration: null };
  if (rest === "⊘") return { outcome: "declined", duration: null };
  return { outcome: "failed", duration: null };
}
