/**
 * الغرض: `WR-04` — بطاقةُ «المحادثة» داخلَ رحلةِ الراكبِ ومَهمّةِ السائق: زرٌّ
 *   بعددِ غيرِ المقروء، وسجلٌّ يُسترجَعُ من الخادم، وحقلُ إرسالٍ يُعيدُ المحاولةَ
 *   بالمعرّفِ نفسِه فلا تتكرّرُ الرسالة.
 *   `WR-34` (ADR 0305): الصورُ والرسائلُ الصوتيّة، وصفحاتُ الأقدم، وحقلٌ يتّسعُ بالأسطر،
 *   وتنبيهُ سلامةِ السائق، والنزولُ إلى الجديدِ دونَ انتزاعِ القارئِ من موضعِه.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `rider/active/ActiveRideScreen.tsx` و`driver/job/JobScreen.tsx`.
 *
 * النصوصُ تُمرَّرُ مُترجَمةً من الشاشةِ الحاضنة (`labels`) — فمفاتيحُ الراكبِ في
 * جزءِ `rider-ride` ومفاتيحُ السائقِ في جزءِ `driver`، ولا يُحمِّلُ أحدُهما جزءَ الآخر.
 *
 * ## سلامةُ السائق (ADR 0305 §السلامة)
 * النظامُ **لا يعرفُ** أنّ المركبةَ متوقّفة ولا يدّعي ذلك: لا حسّاسَ حركةٍ ولا سرعةَ GPS
 * تُستعمَلُ حكمًا. السائقُ يرى تنبيهًا عندَ فتحِ المحادثة، ويُقِرُّ بنفسِه أنّه متوقّفٌ في
 * مكانٍ آمنٍ قبلَ أوّلِ صورةٍ أو تسجيل. ولا تشغيلَ تلقائيَّ للصوتِ ولا صوتَ تنبيه.
 */

import {
  type ChangeEvent,
  type FormEvent,
  memo,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useBackOverride } from "../../shell/ScreenFrame.tsx";
import { hapticImpact, openExternalLink } from "../../tg/index.ts";
import { type DeviceFixResult, readFreshDeviceFix } from "../rider/destination/device-fix.ts";
import { type AttentionSource, DOCUMENT_ATTENTION, useAttention } from "./attention.ts";
import { ChatCamera, type ChatCameraLabels } from "./ChatCamera.tsx";
import {
  ChatImage,
  type ChatMediaLabels,
  ChatVideo,
  ChatVoice,
  createLinkCache,
  probeVideo,
} from "./ChatMedia.tsx";
import type { CallPeerPorts } from "./call-peer.ts";
import { cameraSupported, videoRecordingSupported } from "./chat-camera.ts";
import {
  AttachIcon,
  BackIcon,
  BlockedIcon,
  CameraIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  FileIcon,
  ImageIcon,
  MicIcon,
  PhoneIcon,
  PinIcon,
  RecordVideoIcon,
  ReplyIcon,
  SendIcon,
  StopIcon,
  TicksIcon,
  TrashIcon,
  VideoIcon,
} from "./chat-icons.tsx";
import {
  formatDuration,
  type PreparedImage,
  prepareChatImage,
  type RecordedVoice,
  type StartVoiceRecording,
  startBrowserVoiceRecording,
  type VoiceRecording,
  VoiceStartError,
  type VoiceStartFailure,
  voiceRecordingSupported,
} from "./chat-media-capture.ts";
import {
  type CallBus,
  type CallBusListener,
  type CallLabels,
  callLineText,
  useOrderCall,
} from "./OrderCall.tsx";
import {
  applyDeletedSeqs,
  applyHistoryPage,
  applyThread,
  type CallApi,
  type ChatApi,
  type ChatAttachmentLink,
  type ChatFailure,
  type ChatLocation,
  type ChatMediaFailure,
  type ChatMessage,
  type ChatSnapshot,
  callLineOf,
  chatFailureOf,
  fromWireMessage,
  mediaFailureOf,
  mergeMessages,
  newClientMessageId,
  type PendingMedia,
  type PendingMessage,
  productionCallApi,
  productionChatApi,
  settlePending,
} from "./order-chat-client.ts";
import {
  type ChatSocketFactory,
  type ChatSocketHandle,
  productionChatSocket,
} from "./order-chat-socket.ts";

export interface OrderChatLabels extends ChatMediaLabels {
  readonly title: string;
  readonly open: string;
  readonly hide: string;
  readonly unread: string;
  readonly placeholder: string;
  readonly send: string;
  readonly sending: string;
  readonly failed: string;
  readonly retry: string;
  readonly closed: string;
  readonly empty: string;
  readonly loadFailed: string;
  readonly unavailable: string;
  readonly seen: string;
  readonly counterpart: string;
  readonly status: string;
  readonly refresh: string;
  /** `WR-05` — «{amount}» يُستبدَلُ بالمبلغ. */
  readonly offerFixed: string;
  readonly offerSuggested: string;
  readonly offerOpen: string;
  /** `WR-04` — مشاركةُ نقطةِ الموقعِ داخلَ المحادثة. */
  readonly shareLocation: string;
  readonly locating: string;
  readonly locationPreview: string;
  readonly sendLocation: string;
  readonly cancel: string;
  readonly locationFailed: string;
  readonly locationMessage: string;
  readonly openInMaps: string;
  /** «{value}» يُستبدَلُ بدقّةِ القراءةِ بالمتر. */
  readonly accuracy: string;
  /** `WR-04` — الترجمة: النصُّ الأصليُّ يبقى متاحًا بنقرة. */
  readonly translated: string;
  readonly showOriginal: string;
  readonly showTranslation: string;
  /** `WR-04` (ADR 0277) — الإفصاحُ: الرسائلُ النصّيّةُ تُترجَمُ آليًّا عبرَ خدمةٍ خارجيّة. */
  readonly translationNotice: string;
  /** `WR-34` — قائمةُ المرفقاتِ والصورةُ والصوت. */
  readonly attach: string;
  readonly attachImage: string;
  readonly recordVoice: string;
  readonly imagePreview: string;
  readonly sendImage: string;
  readonly preparingImage: string;
  /** «{time}» يُستبدَلُ بالمدّة. */
  readonly recording: string;
  readonly stopRecording: string;
  readonly cancelRecording: string;
  readonly voicePreview: string;
  readonly sendVoice: string;
  readonly micDenied: string;
  readonly micUnsupported: string;
  readonly micNoDevice: string;
  readonly micFailed: string;
  readonly voiceTooShort: string;
  readonly mediaTooLarge: string;
  readonly mediaUnsupported: string;
  readonly mediaQuota: string;
  readonly mediaDisabled: string;
  readonly mediaFailed: string;
  readonly remove: string;
  readonly loadOlder: string;
  readonly loadingOlder: string;
  readonly newMessages: string;
  /** `WR-34` — للسائقِ وحدَه (تمرِّرُها شاشةُ المهمّة). */
  readonly driverSafetyNotice?: string;
  readonly driverSafetyDismiss?: string;
  readonly driverSafetyGate?: string;
  readonly driverSafetyConfirm?: string;
  /** `WR-52` (ADR 0314) — الفيديو، ورأسُ الغرفةِ بملءِ الشاشة، والفواصلُ، والمكالمة. */
  readonly attachVideo?: string;
  readonly videoPreview?: string;
  readonly sendVideo?: string;
  readonly preparingVideo?: string;
  /** «{max}» يُستبدَلُ بأطولِ مدّة. */
  readonly videoTooLong?: string;
  readonly back?: string;
  readonly today?: string;
  readonly yesterday?: string;
  readonly delivered?: string;
  readonly call?: CallLabels;
  /** `WR-53` (ADR 0315) — الحذفُ والردُّ والحضورُ والمسجِّل. */
  readonly actions?: ChatActionLabels;
}

/** `WR-53` — نصوصُ القائمةِ والحضورِ والمسجِّل؛ تبنيها `chatActionLabels` من بادئةِ الشاشة. */
export interface ChatActionLabels {
  readonly reply: string;
  readonly copy: string;
  readonly copied: string;
  readonly deleteForAll: string;
  readonly deleteConfirm: string;
  readonly deleteFailed: string;
  readonly deleted: string;
  readonly deletedMine: string;
  readonly replyingTo: string;
  readonly you: string;
  readonly cancelReply: string;
  readonly typing: string;
  readonly online: string;
  readonly messageActions: string;
  readonly deleteRecording: string;
  readonly stopAndListen: string;
  readonly speed: string;
  readonly jumpDown: string;
  readonly caption: string;
  /** `WR-54` (ADR 0316) — ورقةُ المرفقاتِ والكاميرا، وتنبيهُ «رسالةٌ جديدة» على الزرّ. */
  readonly attachTitle: string;
  readonly cameraPhoto: string;
  readonly cameraVideo: string;
  readonly galleryImage: string;
  readonly galleryVideo: string;
  readonly deviceFile: string;
  readonly cameraTitle: string;
  readonly cameraClose: string;
  readonly switchCamera: string;
  readonly takePhoto: string;
  readonly startVideo: string;
  readonly stopVideo: string;
  readonly cameraStarting: string;
  readonly cameraDenied: string;
  readonly cameraUnsupported: string;
  readonly cameraNoDevice: string;
  readonly cameraFailed: string;
  readonly useSystemCamera: string;
  /** «{count}» يُستبدَلُ بعددِ غيرِ المقروء. */
  readonly newMessagesCount: string;
  readonly tapToRead: string;
}

export const CHAT_ACTION_KEYS = [
  "reply",
  "copy",
  "copied",
  "deleteForAll",
  "deleteConfirm",
  "deleteFailed",
  "deleted",
  "deletedMine",
  "replyingTo",
  "you",
  "cancelReply",
  "typing",
  "online",
  "messageActions",
  "deleteRecording",
  "stopAndListen",
  "speed",
  "jumpDown",
  "caption",
  "attachTitle",
  "cameraPhoto",
  "cameraVideo",
  "galleryImage",
  "galleryVideo",
  "deviceFile",
  "cameraTitle",
  "cameraClose",
  "switchCamera",
  "takePhoto",
  "startVideo",
  "stopVideo",
  "cameraStarting",
  "cameraDenied",
  "cameraUnsupported",
  "cameraNoDevice",
  "cameraFailed",
  "useSystemCamera",
  "newMessagesCount",
  "tapToRead",
] as const satisfies readonly (keyof ChatActionLabels)[];

/** يبني نصوصَ `WR-53` من بادئةِ الشاشة (`rider.active.chat.` أو `driver.job.chat.`). */
export function chatActionLabels(
  t: (key: string) => string,
  // تنتهي بنقطةٍ كي لا تحسبَها حواجزُ العقودِ مفتاحاً مستقلّاً.
  prefix: "rider.active.chat." | "driver.job.chat.",
): ChatActionLabels {
  const out: Record<string, string> = {};
  for (const key of CHAT_ACTION_KEYS) out[key] = t(`${prefix}actions.${key}`);
  return out as unknown as ChatActionLabels;
}

type LocationDraft =
  | { readonly state: "idle" }
  | { readonly state: "locating" }
  | { readonly state: "preview"; readonly location: ChatLocation }
  | { readonly state: "failed" };

type VideoDraft =
  | { readonly state: "idle" }
  | { readonly state: "preparing" }
  | {
      readonly state: "preview";
      readonly blob: Blob;
      readonly url: string | null;
      readonly durationMs: number;
      readonly width: number | null;
      readonly height: number | null;
    }
  | { readonly state: "failed"; readonly reason: "too_large" | "too_long" | "unsupported" };

type ImageDraft =
  | { readonly state: "idle" }
  | { readonly state: "preparing" }
  | {
      readonly state: "preview";
      readonly blob: Blob;
      readonly url: string | null;
      readonly width: number | null;
      readonly height: number | null;
    }
  | { readonly state: "failed"; readonly reason: "too_large" | "unsupported" };

type VoiceDraft =
  | { readonly state: "idle" }
  | { readonly state: "starting" }
  | { readonly state: "recording"; readonly startedAt: number }
  | { readonly state: "stopping" }
  | { readonly state: "preview"; readonly voice: RecordedVoice; readonly url: string | null }
  | { readonly state: "failed"; readonly reason: VoiceStartFailure | "too_short" };

/** ما ينتظرُ إقرارَ السائقِ قبلَ أن يبدأ. */
type GatedAction = "image" | "voice" | "video" | "camera-photo" | "camera-video" | "file" | null;

/** `WR-54` — أنواعُ «ملفٍّ من الجهاز»: صراحةً لا «كلُّ الصور» — فيفتحُ Android مديرَ الملفّات لا منتقيَ الصور. */
const DEVICE_FILE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
].join(",");

/** `WR-52` — الأنواعُ التي يقبلُها الخادم (`CHAT_MEDIA_LIMITS`)؛ غيرُها يُرفَضُ قبلَ الرفع. */
export const CHAT_VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;

/** `WR-05` — سطرُ السعرِ بمعناه، أو `null` لطلبٍ أقدمَ من السياسة. */

export function chatOfferLine(
  labels: Pick<OrderChatLabels, "offerFixed" | "offerSuggested" | "offerOpen">,
  offerMode: "fixed" | "suggested" | "open" | null,
  offerSar: number | null,
): string | null {
  if (offerMode === "open") return labels.offerOpen;
  if (offerSar === null) return null;
  if (offerMode === "fixed") return labels.offerFixed.replace("{amount}", String(offerSar));
  if (offerMode === "suggested") {
    return labels.offerSuggested.replace("{amount}", String(offerSar));
  }
  return null;
}

export interface OrderChatProps {
  readonly orderId: string;
  readonly labels: OrderChatLabels;
  /** حالةُ الطلبِ مُترجَمةً من الشاشةِ الحاضنة — تظهرُ في رأسِ الغرفة. */
  readonly statusText: string;
  readonly api?: ChatApi;
  readonly socket?: ChatSocketFactory | null;
  /** يُفتَحُ مبسوطاً — للاختبارِ والروابطِ التي تقصدُ المحادثةَ مباشرةً. */
  readonly initiallyOpen?: boolean;
  /** قراءةُ الموقعِ عندَ ضغطِ «شارك موقعي» وحدَه — لا قبلَه ولا في الخلفيّة. */
  readonly readFix?: () => Promise<DeviceFixResult>;
  readonly openLink?: (url: string) => unknown;
  /** `WR-34` — منافذُ الجهازِ (تُستبدَلُ في الاختبار). */
  readonly startRecording?: StartVoiceRecording;
  readonly canRecordVoice?: () => boolean;
  readonly prepareImage?: (file: Blob, maxBytes: number) => Promise<PreparedImage>;
  /** `WR-52` — «المستخدمُ أمامَ الشاشة» (تُعلَّمُ الرسائلُ مقروءةً حينَها وحدَها). */
  readonly attention?: AttentionSource;
  /** `WR-52` — المكالمات (تُستبدَلُ في الاختبار). */
  readonly callApi?: CallApi;
  readonly callPorts?: CallPeerPorts;
  readonly callsSupported?: () => boolean;
  readonly probeVideoFile?: typeof probeVideo;
  /** `WR-54` — هل تُفتَحُ الكاميرا داخلَ التطبيق (تُستبدَلُ في الاختبار). */
  readonly canUseCamera?: () => boolean;
  readonly canRecordVideo?: () => boolean;
  /** `WR-54` — بثُّ الكاميرا (يُستبدَلُ في الاختبار). */
  readonly openCameraStream?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  /**
   * `WR-54` — سطرٌ هادئٌ يُعلَّقُ على زرِّ المحادثةِ حينَ تصلُ رسالةٌ لم تُقرأ، فيلتقطُه الدليلُ
   * الهادئ (`QuietGuide`) ويشيرُ إليه. غيابُه ⇒ لا إشارة.
   */
  readonly nudgeLabel?: string;
  /**
   * `WR-55` (ADR 0317) — المحادثةُ المباشرة: سطرُ الحالِ في رأسِ الغرفةِ بدلَ «الحالة: …»،
   * ونصُّ القفلِ بدلَ «انتهت المحادثة» (السببُ من القاعدة)، وإبلاغُ الحاضنةِ بكلِّ لقطةٍ
   * لتعرضَ الإعداداتِ بحالِها الأخير.
   */
  readonly headStatus?: string;
  readonly closedText?: string;
  /**
   * `WR-73` (ADR 0335) — هامشُ إيقافِ التسجيلِ قبلَ الحدّ: الخادمُ يقيسُ المدّةَ من محتوى الملفِّ بلا
   * هامش، فيتوقّفُ المسجِّلُ قبلَ الحدِّ بهذا القدرِ كي لا يُرفَضَ تسجيلٌ آليُّ الإيقافِ بأجزاءٍ من
   * الثانية. الحدُّ المعروضُ لا يتغيّر. غيابُه (محادثةُ الطلب) ⇒ صفر، والسلوكُ كما كان.
   */
  readonly recordingHeadroomMs?: number;
  readonly onSnapshot?: (snapshot: ChatSnapshot) => void;
  /**
   * `WR-72` (ADR 0334) — الغرفةُ المباشرة: «غيرُ موجودة» بعدَ أن كانت (حظرٌ في أيِّ اتّجاه) تُخفي البطاقةَ كلَّها
   * كغرفةٍ لم توجَد قطّ — بلا نصٍّ يُسمّي سببًا ولا رسائلَ قديمةٍ على الشاشة. محادثةُ الطلبِ لا تمرّره.
   */
  readonly goneWhenNotFound?: boolean;
  /**
   * `WR-72` (ADR 0334) — يُنادى مرّةً حينَ تختفي الغرفةُ المباشرة (`goneWhenNotFound`): ليُسقِطَ الحاويَ ما عرضَه
   * من اسمٍ وإعداداتٍ فيصيرَ كغرفةٍ لم توجَد قطّ.
   */
  readonly onGone?: () => void;
  /**
   * `WR-75` (ADR 0337) — الغرفةُ المباشرة: `cards:changed` من القناةِ نفسِها يُبلَّغُ إلى الحاويةِ لتقرأَ
   * البطاقاتِ من جديد. محادثةُ الطلبِ لا تمرّره.
   */
  readonly onCardsChanged?: () => void;
}

const MESSAGE_MAX = 1000;
/** أقصرُ تسجيلٍ يُرسَل — يطابقُ حدَّ الخادم (300ms) بهامشٍ يمنعُ النقرةَ العابرة. */
const VOICE_MIN_MS = 1000;
const NEAR_BOTTOM_PX = 96;
const TEXTAREA_MAX_PX = 128;
/** `WR-53` — نبضُ الحضورِ (الخادمُ يُبقيه 45 ثانية) و«يكتب…» (إرسالٌ وعرض). */
/**
 * `WR-72` (ADR 0334) — متى تختفي البطاقةُ كلُّها: لا غرفةَ لهذا الطلبِ (`not_found` قبلَ أيِّ لقطة)، أو غرفةٌ مباشرةٌ
 * صارت «غيرَ موجودة» بعدَ أن فُتحت. ولا تُفرِّقُ بينَ السببين: لا نصَّ ولا رسائلَ قديمةً تكشفُ حظرًا.
 */
export function chatHidden(
  failure: ChatFailure | null,
  hasSnapshot: boolean,
  goneWhenNotFound: boolean,
): boolean {
  if (failure !== "not_found") return false;
  return !hasSnapshot || goneWhenNotFound;
}

export const PRESENCE_BEAT_MS = 25_000;
export const TYPING_SEND_MS = 2_500;
export const TYPING_SHOW_MS = 4_500;

/** `WR-53` — هلْ يحقُّ لي «الحذفُ لدى الجميع»: رسالتي، غيرُ سطرِ مكالمة، داخلَ النافذة. */
export function canDeleteForAll(
  m: ChatMessage,
  windowSeconds: number,
  now: number = Date.now(),
): boolean {
  if (!m.mine || m.kind === "call" || m.kind === "deleted" || windowSeconds <= 0) return false;
  const at = Date.parse(m.createdAt);
  return Number.isFinite(at) && now - at < windowSeconds * 1000;
}

/** مؤشّرٌ دقيق (فأرة) ⇒ حاسوب: Enter يُرسِل. */
function finePointer(): boolean {
  return typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
}

function haptic(style: "light" | "medium"): void {
  hapticImpact(style);
}

/**
 * `WR-52` — متى يتقدّمُ موضعُ القراءة: الغرفةُ مفتوحةٌ **والمستخدمُ أمامَها** وثمّةَ جديد.
 * لوحةٌ مفتوحةٌ في الخلفيّةِ لا تُعلِّمُ شيئاً — وإلّا أُلغيَ إشعارُ تيليجرام قبلَ إرسالِه.
 */
export function shouldMarkRead(input: {
  readonly open: boolean;
  readonly attended: boolean;
  readonly lastSeq: number;
  readonly myRead: number;
}): boolean {
  return input.open && input.attended && input.lastSeq > 0 && input.lastSeq > input.myRead;
}

/** `WR-52` — مفتاحُ اليومِ المحلّيّ لفواصلِ التاريخ. */
export function dayKeyOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`;
}

export function dayLabelOf(
  iso: string,
  labels: Pick<OrderChatLabels, "today" | "yesterday">,
  now: Date = new Date(),
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const key = dayKeyOf(iso);
  if (key === dayKeyOf(now.toISOString())) return labels.today ?? "";
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (key === dayKeyOf(yesterday.toISOString())) return labels.yesterday ?? "";
  return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getFullYear())}`;
}

/** رسائلُ متتاليةٌ من المرسِلِ نفسِه في غضونِ ثلاثِ دقائقَ تُجمَعُ في كتلةٍ واحدة. */
const GROUP_GAP_MS = 180_000;

export function continuesGroup(previous: ChatMessage | undefined, current: ChatMessage): boolean {
  if (previous === undefined || previous.mine !== current.mine) return false;
  if (previous.kind === "call" || current.kind === "call") return false;
  if (dayKeyOf(previous.createdAt) !== dayKeyOf(current.createdAt)) return false;
  return Date.parse(current.createdAt) - Date.parse(previous.createdAt) < GROUP_GAP_MS;
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function objectUrl(blob: Blob): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  try {
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function revoke(url: string | null | undefined): void {
  if (url && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export function micMessage(
  labels: OrderChatLabels,
  reason: VoiceStartFailure | "too_short",
): string {
  if (reason === "denied") return labels.micDenied;
  if (reason === "unsupported") return labels.micUnsupported;
  if (reason === "no_device") return labels.micNoDevice;
  if (reason === "too_short") return labels.voiceTooShort;
  return labels.micFailed;
}

export function mediaFailureMessage(labels: OrderChatLabels, reason: ChatMediaFailure): string {
  if (reason === "too_large") return labels.mediaTooLarge;
  if (reason === "unsupported") return labels.mediaUnsupported;
  if (reason === "quota") return labels.mediaQuota;
  if (reason === "disabled") return labels.mediaDisabled;
  return labels.mediaFailed;
}

function withoutFailure(item: PendingMessage): PendingMessage {
  const { mediaFailure: _dropped, ...rest } = item;
  return rest;
}

type LinkGetter = (attachmentId: string, fresh?: boolean) => Promise<ChatAttachmentLink>;

interface RowProps {
  readonly message: ChatMessage;
  readonly seen: boolean;
  readonly showingOriginal: boolean;
  readonly localUrl: string | null;
  readonly labels: OrderChatLabels;
  readonly getLink: LinkGetter | null;
  readonly onToggleOriginal: (id: string) => void;
  readonly renderLocation: (location: ChatLocation) => ReactNode;
  /** `WR-52` — امتدادُ كتلةِ المرسِلِ نفسِه (بلا ذيلٍ ولا فراغ). */
  readonly grouped?: boolean;
  /** `WR-53` — ضغطةٌ مطوّلةٌ أو نقرةٌ يمنى ⇒ قائمةُ «ردّ · نسخ · حذف». */
  readonly onAction?: (message: ChatMessage) => void;
  /** `WR-53` — نقرُ الاقتباسِ ينقلُ إلى الأصل. */
  readonly onJump?: (seq: number) => void;
  /** `WR-53` — وميضُ الرسالةِ التي قُفِزَ إليها. */
  readonly flash?: boolean;
}

/** `WR-53` — مدّةُ الضغطةِ المطوّلةِ التي تفتحُ القائمة (كتيليجرام وواتساب). */
export const LONG_PRESS_MS = 450;

/** نصٌّ قصيرٌ للاقتباسِ وللمعاينة — نوعُ الوسيطِ بكلمتِه، والنصُّ بسطرٍ واحد. */
export function snippetOf(
  ref: { readonly kind: string; readonly body: string },
  labels: OrderChatLabels,
): string {
  if (ref.kind === "deleted") return labels.actions?.deleted ?? "";
  if (ref.kind === "image") return labels.imageMessage;
  if (ref.kind === "voice") return labels.voiceMessage;
  if (ref.kind === "video") return labels.videoMessage ?? labels.imageMessage;
  if (ref.kind === "location") return labels.locationMessage;
  const line = ref.body.replace(/\s+/g, " ").trim();
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

/**
 * رفعُ الإصبعِ بعدَ ضغطةٍ مطوّلةٍ يُولِّدُ في الجوّالِ نقرةً تقعُ على ما ظهرَ تحتَه (خلفيّةِ القائمة)
 * فتُغلِقُها فوراً — تُبتلَعُ تلك النقرةُ وحدَها (أوّلُ نقرةٍ خلالَ 600ms).
 */
export function swallowNextClick(target: Document | undefined = globalThis.document): void {
  if (target === undefined) return;
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    done();
  };
  const done = () => {
    clearTimeout(timer);
    target.removeEventListener("click", swallow, true);
  };
  target.addEventListener("click", swallow, true);
  const timer = setTimeout(done, 600);
}

/** ضغطةٌ مطوّلةٌ تلمسيّةٌ أو بالفأرة، وتُلغى بالتمرير (حركةٌ أكبرُ من 10px). */
function useLongPress(onLong: (() => void) | undefined) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);
  const fired = useRef(false);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    origin.current = null;
  };
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  if (onLong === undefined) return {};
  return {
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target as HTMLElement;
      // الأزرارُ داخلَ الفقاعة (اقتباس، تشغيل) تقبلُ الضغطَ المطوَّلَ أيضاً — ونقرتُها التاليةُ تُبتلَع.
      if (target.closest("audio, video, input, textarea")) return;
      fired.current = false;
      origin.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
      timer.current = setTimeout(() => {
        timer.current = null;
        fired.current = true;
        onLong();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (event: ReactPointerEvent) => {
      const o = origin.current;
      if (o === null || event.pointerId !== o.id) return;
      if (Math.abs(event.clientX - o.x) > 10 || Math.abs(event.clientY - o.y) > 10) clear();
    },
    // مؤشّرٌ آخرُ (فأرةٌ عابرةٌ أو إصبعٌ ثانٍ) لا يُلغي ضغطةَ الإصبعِ الأوّل.
    onPointerUp: (event: ReactPointerEvent) => {
      if (origin.current?.id !== event.pointerId) return;
      clear();
      if (fired.current) {
        fired.current = false;
        swallowNextClick();
      }
    },
    onPointerCancel: (event: ReactPointerEvent) => {
      if (origin.current?.id === event.pointerId) clear();
    },
    onPointerLeave: (event: ReactPointerEvent) => {
      if (origin.current?.id === event.pointerId) clear();
    },
    onContextMenu: (event: ReactMouseEvent) => {
      event.preventDefault();
      clear();
      onLong();
    },
  };
}

/** سطرٌ مؤكَّد — `memo` كي لا يُعادَ رسمُ مئاتِ الفقاعاتِ عندَ كلِّ حرفٍ في الحقل. */
export const MessageRow = memo(function MessageRow({
  message: m,
  seen,
  showingOriginal,
  localUrl,
  labels,
  getLink,
  onToggleOriginal,
  renderLocation,
  grouped = false,
  onAction,
  onJump,
  flash = false,
}: RowProps) {
  const press = useLongPress(
    onAction === undefined || m.kind === "deleted" ? undefined : () => onAction(m),
  );
  let body: ReactNode;
  if (m.kind === "call") {
    const line = callLineOf(m.body);
    const lineFailed = line.outcome === "failed";
    const lineMissed = line.outcome === "missed" || line.outcome === "declined";
    const text = labels.call === undefined ? m.body : callLineText(labels.call, line, m.mine);
    return (
      <li
        className={
          lineFailed
            ? "ocht__call-line ocht__call-line--failed"
            : lineMissed
              ? "ocht__call-line ocht__call-line--missed"
              : "ocht__call-line"
        }
      >
        <span aria-hidden="true">📞</span>
        <span dir="auto">{text}</span>
        <span className="ocht__time">{timeOf(m.createdAt)}</span>
      </li>
    );
  }
  if (m.kind === "deleted") {
    return (
      <li
        data-seq={m.seq}
        className={`ocht__msg ${m.mine ? "ocht__msg--mine" : "ocht__msg--theirs"} ocht__msg--deleted${grouped ? " ocht__msg--cont" : ""}`}
      >
        <span className="ocht__body ocht__deleted">
          <BlockedIcon />
          {m.mine
            ? (labels.actions?.deletedMine ?? labels.actions?.deleted ?? "")
            : (labels.actions?.deleted ?? "")}
        </span>
        <span className="ocht__time">{timeOf(m.createdAt)}</span>
      </li>
    );
  }
  if (m.kind === "location" && m.location !== null) {
    body = renderLocation(m.location);
  } else if (m.kind === "image") {
    body = (
      <ChatImage
        attachment={m.attachment ?? null}
        localUrl={localUrl}
        getLink={getLink}
        labels={labels}
      />
    );
  } else if (m.kind === "video") {
    body = (
      <ChatVideo
        attachment={m.attachment ?? null}
        localUrl={localUrl}
        durationMs={m.attachment?.durationMs ?? null}
        getLink={getLink}
        labels={labels}
      />
    );
  } else if (m.kind === "voice") {
    body = (
      <ChatVoice
        attachment={m.attachment ?? null}
        localUrl={localUrl}
        durationMs={m.attachment?.durationMs ?? null}
        getLink={getLink}
        labels={labels}
      />
    );
  } else if (m.translation === null) {
    body = (
      <span className="ocht__body" dir="auto">
        {m.body}
      </span>
    );
  } else {
    body = (
      <>
        <span className="ocht__body" dir="auto">
          {showingOriginal ? m.body : m.translation.text}
        </span>
        <span className="ocht__tr">
          {showingOriginal ? null : <span>{labels.translated} · </span>}
          <button type="button" className="ocht__tr-toggle" onClick={() => onToggleOriginal(m.id)}>
            {showingOriginal ? labels.showTranslation : labels.showOriginal}
          </button>
        </span>
      </>
    );
  }
  const media = m.kind === "image" || m.kind === "voice" || m.kind === "video";
  const reply = m.replyTo ?? null;
  return (
    <li
      data-seq={m.seq}
      className={`ocht__msg ${m.mine ? "ocht__msg--mine" : "ocht__msg--theirs"}${media ? " ocht__msg--media" : ""}${grouped ? " ocht__msg--cont" : ""}${flash ? " ocht__msg--flash" : ""}`}
      {...press}
    >
      {reply === null ? null : (
        <button
          type="button"
          className={`ocht__quote${reply.mine ? " ocht__quote--mine" : ""}`}
          onClick={() => onJump?.(reply.seq)}
        >
          <span className="ocht__quote-who">
            {reply.mine ? (labels.actions?.you ?? "") : labels.counterpart}
          </span>
          <span className="ocht__quote-text" dir="auto">
            {snippetOf(reply, labels)}
          </span>
        </button>
      )}
      {body}
      <span className="ocht__time">
        {timeOf(m.createdAt)}
        {m.mine ? (
          // ✓ وصلَت الخادم · ✓✓ قرأَها الطرفُ الآخر — والكلمةُ لقارئِ الشاشة.
          <span className={`ocht__tick${seen ? " ocht__tick--seen" : ""}`}>
            <TicksIcon seen={seen} />
            <span className="ocht__sr">{seen ? labels.seen : (labels.delivered ?? "")}</span>
          </span>
        ) : null}
      </span>
    </li>
  );
});

export function OrderChat({
  orderId,
  labels,
  statusText,
  api = productionChatApi,
  socket = productionChatSocket,
  initiallyOpen = false,
  readFix = readFreshDeviceFix,
  openLink = openExternalLink,
  startRecording = startBrowserVoiceRecording,
  canRecordVoice = voiceRecordingSupported,
  prepareImage = prepareChatImage,
  attention = DOCUMENT_ATTENTION,
  callApi = productionCallApi,
  callPorts,
  callsSupported: callsSupportedProbe,
  probeVideoFile = probeVideo,
  canUseCamera = cameraSupported,
  canRecordVideo = videoRecordingSupported,
  openCameraStream,
  nudgeLabel,
  headStatus,
  closedText,
  onSnapshot,
  recordingHeadroomMs = 0,
  goneWhenNotFound = false,
  onGone,
  onCardsChanged,
}: OrderChatProps) {
  const onCardsChangedRef = useRef(onCardsChanged);
  onCardsChangedRef.current = onCardsChanged;
  const baseId = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const [snapshot, setSnapshot] = useState<ChatSnapshot | null>(null);
  const [failure, setFailure] = useState<ChatFailure | null>(null);
  const [pending, setPending] = useState<readonly PendingMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState(false);
  const [locationDraft, setLocationDraft] = useState<LocationDraft>({ state: "idle" });
  const [imageDraft, setImageDraft] = useState<ImageDraft>({ state: "idle" });
  const [videoDraft, setVideoDraft] = useState<VideoDraft>({ state: "idle" });
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraft>({ state: "idle" });
  const [menuOpen, setMenuOpen] = useState(false);
  const [cameraMode, setCameraMode] = useState<"photo" | "video" | null>(null);
  const [originals, setOriginals] = useState<ReadonlySet<string>>(new Set());
  const [olderState, setOlderState] = useState<"idle" | "loading" | "failed">("idle");
  // `WR-55` — الحاضنةُ تقرأُ حالَ العلاقةِ من اللقطةِ نفسِها (لا قراءةٌ ثانيةٌ للخادم).
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;
  const gone = goneWhenNotFound && chatHidden(failure, snapshot !== null, true);
  useEffect(() => {
    if (gone) onGoneRef.current?.();
  }, [gone]);
  useEffect(() => {
    if (snapshot !== null) onSnapshotRef.current?.(snapshot);
  }, [snapshot]);
  const [unseenBelow, setUnseenBelow] = useState(0);
  const [safetyDismissed, setSafetyDismissed] = useState(false);
  const [safetyAcked, setSafetyAcked] = useState(false);
  const [gated, setGated] = useState<GatedAction>(null);
  const [tick, setTick] = useState(0);
  // `WR-53` — الردُّ والقائمةُ والحذفُ والحضور.
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [actionFor, setActionFor] = useState<ChatMessage | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [flashSeq, setFlashSeq] = useState<number | null>(null);
  const [peerActive, setPeerActive] = useState<boolean | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const snapshotRef = useRef<ChatSnapshot | null>(null);
  const inFlight = useRef(false);
  const listRef = useRef<HTMLOListElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const videoFileRef = useRef<HTMLInputElement | null>(null);
  // `WR-54` — كاميرا النظامِ (بديلٌ) وملفُّ الجهاز.
  const photoCaptureRef = useRef<HTMLInputElement | null>(null);
  const videoCaptureRef = useRef<HTMLInputElement | null>(null);
  const deviceFileRef = useRef<HTMLInputElement | null>(null);
  const videoOnRef = useRef(false);
  const socketRef = useRef<ChatSocketHandle | null>(null);
  const callListeners = useRef(new Set<CallBusListener>());
  const attended = useAttention(attention);
  const recordingRef = useRef<VoiceRecording | null>(null);
  const nearBottom = useRef(true);
  const restoreFrom = useRef<number | null>(null);
  const previews = useRef(new Map<string, string>());
  const rowsBefore = useRef(0);

  const again = useRef(false);

  const getLink = useMemo<LinkGetter | null>(() => {
    const fetchLink = api.attachmentUrl;
    if (fetchLink === undefined) return null;
    return createLinkCache((attachmentId) => fetchLink(orderId, attachmentId));
  }, [api, orderId]);

  const refresh = useCallback(async (): Promise<void> => {
    // إشارةٌ وصلت أثناءَ استرجاعٍ جارٍ لا تُهمَل: تُعادُ القراءةُ بعدَه مرّةً واحدة.
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      const current = snapshotRef.current;
      // `WR-34`: الفتحُ الأوّلُ يقرأُ آخرَ صفحةٍ لا أوّلَها؛ وما بعدَه تزايديٌّ بالتسلسل.
      const next =
        current === null && api.fetchTail !== undefined
          ? applyHistoryPage(null, await api.fetchTail(orderId))
          : applyThread(current, await api.fetchAfter(orderId, current?.lastSeq ?? 0));
      snapshotRef.current = next;
      setSnapshot(next);
      setPending((p) => settlePending(p, next.messages));
      setFailure(null);
    } catch (error) {
      setFailure(chatFailureOf(error));
    } finally {
      inFlight.current = false;
    }
    if (again.current) {
      again.current = false;
      await refresh();
    }
  }, [api, orderId]);

  const loadOlder = useCallback(async () => {
    const current = snapshotRef.current;
    const first = current?.messages[0];
    if (current === null || first === undefined || api.fetchBefore === undefined) return;
    setOlderState("loading");
    try {
      const wire = await api.fetchBefore(orderId, first.seq);
      const latest = snapshotRef.current ?? current;
      const next = applyHistoryPage(latest, wire);
      // الحفاظُ على موضعِ القارئ: يُستعادُ بعدَ الرسمِ بفارقِ الارتفاع.
      restoreFrom.current = listRef.current?.scrollHeight ?? null;
      snapshotRef.current = { ...next, lastSeq: Math.max(latest.lastSeq, next.lastSeq) };
      setSnapshot(snapshotRef.current);
      setOlderState("idle");
    } catch {
      setOlderState("failed");
    }
  }, [api, orderId]);

  // أوّلُ قراءةٍ، ثمَّ القناةُ إن وُجِدَت.
  useEffect(() => {
    snapshotRef.current = null;
    setSnapshot(null);
    void refresh();
    if (socket === null) return undefined;
    const handle = socket(orderId, {
      onJoined: () => {
        setLive(true);
        void refresh();
        // `WR-75` — ما فاتَ من `cards:changed` أثناءَ الانقطاعِ يُستدرَكُ بقراءةٍ عندَ العودة.
        onCardsChangedRef.current?.();
      },
      onUpdate: (lastSeq) => {
        if (lastSeq > (snapshotRef.current?.lastSeq ?? 0)) void refresh();
      },
      onLost: () => setLive(false),
      onCardsChanged: () => onCardsChangedRef.current?.(),
      // `WR-52` — أحداثُ المكالمةِ تُوزَّعُ على المستمعين (`useOrderCall`).
      onCallState: (callId, state) => {
        for (const listener of callListeners.current) listener.onState(callId, state);
      },
      onCallSignal: (callId, fromRole, data) => {
        for (const listener of callListeners.current) listener.onSignal(callId, fromRole, data);
      },
      // `WR-53` — «متّصلٌ الآن» و«يكتب…» من الطرفِ الآخرِ وحدَه.
      onPresence: (fromRole, active) => {
        if (fromRole === snapshotRef.current?.myRole) return;
        setPeerActive(active);
        if (!active) setPeerTyping(false);
      },
      onTyping: (fromRole) => {
        if (fromRole === snapshotRef.current?.myRole) return;
        setPeerTyping(true);
        setPeerActive(true);
        if (typingTimer.current !== null) clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setPeerTyping(false), TYPING_SHOW_MS);
      },
    });
    socketRef.current = handle;
    return () => {
      socketRef.current = null;
      if (typingTimer.current !== null) clearTimeout(typingTimer.current);
      handle.close();
    };
  }, [orderId, refresh, socket]);

  // `WR-53` — الحضور: «أنا أمامَ المحادثة» ما دامت مفتوحةً والمستخدمُ أمامَها، مُجدَّدًا كلَّ
  // ‏25 ثانيةً (الخادمُ يُبقيه 45). فيُرجئُ العاملُ إشعارَ تيليجرام لمن يقرأُ الآن، ويرسلُه فورًا
  // لمن غابَ عنها.
  const present = open && attended && live;
  useEffect(() => {
    const handle = socketRef.current;
    if (handle?.sendPresence === undefined) return undefined;
    if (!present) {
      handle.sendPresence(false);
      return undefined;
    }
    // نبضٌ على القناةِ نفسِها لا استقصاءٌ للخادم (`ADR 0035` §4 قائمة): لا طلبَ HTTP فيه.
    let beat: ReturnType<typeof setTimeout> | null = null;
    const pulse = () => {
      socketRef.current?.sendPresence?.(true);
      beat = setTimeout(pulse, PRESENCE_BEAT_MS);
    };
    pulse();
    return () => {
      if (beat !== null) clearTimeout(beat);
      socketRef.current?.sendPresence?.(false);
    };
  }, [present]);

  // يكفي ظهورُ رسالةٍ من الطرفِ الآخرِ ليختفيَ «يكتب…».
  const lastTheirsSeq = useMemo(() => {
    const list = snapshot?.messages ?? [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const m = list[i];
      if (m !== undefined && !m.mine) return m.seq;
    }
    return 0;
  }, [snapshot?.messages]);
  useEffect(() => {
    if (lastTheirsSeq > 0) setPeerTyping(false);
  }, [lastTheirsSeq]);

  useEffect(() => {
    if (toast === null) return undefined;
    const handle = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(handle);
  }, [toast]);

  useEffect(() => {
    if (flashSeq === null) return undefined;
    const handle = setTimeout(() => setFlashSeq(null), 1400);
    return () => clearTimeout(handle);
  }, [flashSeq]);

  const callBus = useMemo<CallBus>(
    () => ({
      subscribe: (listener) => {
        callListeners.current.add(listener);
        return () => callListeners.current.delete(listener);
      },
      sendSignal: (callId, data) => socketRef.current?.sendCallSignal?.(callId, data),
    }),
    [],
  );

  // لا استقصاءَ دوريّاً (`ADR 0035` §4): ما فاتَ يُسترجَعُ عندَ (إعادةِ) الانضمامِ
  // إلى الغرفة، وعندَ عودةِ المستخدمِ إلى التطبيق، وبزرِّ «تحديث».
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // معايناتُ الجهازِ تُحرَّرُ عندَ مغادرةِ الشاشة، والميكروفونُ يُطفأُ إن كانَ يسجّل.
  useEffect(() => {
    const map = previews.current;
    return () => {
      recordingRef.current?.cancel();
      for (const url of map.values()) revoke(url);
      map.clear();
    };
  }, []);

  // المفتوحةُ **والمستخدمُ أمامَها** تُقرأُ: يتقدّمُ موضعُ القراءةِ إلى آخرِ رسالة.
  // `WR-52`: لوحةٌ مفتوحةٌ والتطبيقُ في الخلفيّةِ أو تيليجرامُ مصغَّرٌ لا تُعلِّمُ شيئاً مقروءاً —
  // وإلّا ألغى العاملُ إشعارَ تيليجرام قبلَ إرسالِه فلا يصلُ الطرفَ الآخرَ شيء.
  const lastSeq = snapshot?.lastSeq ?? 0;
  const myRead = snapshot?.myLastReadSeq ?? 0;
  useEffect(() => {
    if (!shouldMarkRead({ open, attended, lastSeq, myRead })) return;
    api
      .markRead(orderId, lastSeq)
      .then(() => {
        const current = snapshotRef.current;
        if (current === null) return;
        const next = { ...current, myLastReadSeq: lastSeq, unread: 0 };
        snapshotRef.current = next;
        setSnapshot(next);
      })
      .catch(() => undefined);
  }, [api, attended, lastSeq, myRead, open, orderId]);

  // الصفحةُ الأقدمُ تُضافُ فوقَ القارئِ ولا تُحرِّكُه.
  useLayoutEffect(() => {
    const list = listRef.current;
    const from = restoreFrom.current;
    if (list === null || from === null) return;
    restoreFrom.current = null;
    list.scrollTop += list.scrollHeight - from;
  });

  // الجديدُ: ينزلُ السجلُّ إن كانَ القارئُ في آخرِه أو كانَ الجديدُ رسالتَه؛ وإلّا شارةُ «جديد».
  const lastMessage = snapshot?.messages[snapshot.messages.length - 1];
  const rowCount = (snapshot?.messages.length ?? 0) + pending.length;
  const lastKey = `${String(lastMessage?.seq ?? 0)}:${String(pending.length)}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: يُطلَقُ بتغيّرِ آخرِ سطرٍ وحدَه.
  useEffect(() => {
    const list = listRef.current;
    const added = rowCount - rowsBefore.current;
    rowsBefore.current = rowCount;
    if (!open || rowCount === 0 || list === null) return;
    const mineLast = pending.length > 0 || lastMessage?.mine === true;
    if (nearBottom.current || mineLast) {
      if (typeof list.scrollTo === "function") list.scrollTo({ top: list.scrollHeight });
      setUnseenBelow(0);
    } else if (added > 0) {
      setUnseenBelow((n) => n + added);
    }
  }, [open, lastKey]);

  const onListScroll = () => {
    const list = listRef.current;
    if (list === null) return;
    nearBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM_PX;
    if (nearBottom.current) setUnseenBelow(0);
    // `WR-53` — زرُّ «إلى الأسفل» يظهرُ متى ابتعدَ القارئُ عن آخرِ السجلِّ ولو بلا جديد.
    setAwayFromBottom(list.scrollHeight - list.scrollTop - list.clientHeight > list.clientHeight);
  };

  const jumpToBottom = () => {
    const list = listRef.current;
    if (list !== null && typeof list.scrollTo === "function") {
      list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    }
    nearBottom.current = true;
    setUnseenBelow(0);
    setAwayFromBottom(false);
  };

  // عدّادُ التسجيل: مهلةٌ متسلسلةٌ في الثانية أثناءَ التسجيلِ وحدَه (لا مؤقّتَ دائم).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` يُعيدُ جدولةَ المهلةِ التالية.
  useEffect(() => {
    if (voiceDraft.state !== "recording") return undefined;
    const handle = setTimeout(() => setTick((n) => n + 1), 500);
    return () => clearTimeout(handle);
  }, [voiceDraft, tick]);

  // الحقلُ يتّسعُ بالأسطرِ حتّى حدٍّ ثمَّ يُمرَّر.
  // biome-ignore lint/correctness/useExhaustiveDependencies: يُعادُ القياسُ بتغيّرِ النصّ.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input === null) return;
    input.style.height = "auto";
    input.style.height = `${String(Math.min(input.scrollHeight, TEXTAREA_MAX_PX))}px`;
  }, [draft, open]);

  const confirm = useCallback((confirmed: ChatMessage) => {
    const current = snapshotRef.current;
    if (current === null) return;
    const next = {
      ...current,
      messages: mergeMessages(current.messages, [confirmed]),
      lastSeq: Math.max(current.lastSeq, confirmed.seq),
      myLastReadSeq: Math.max(current.myLastReadSeq, confirmed.seq),
    };
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const deliver = useCallback(
    async (item: PendingMessage) => {
      setPending((p) =>
        p.map((x) =>
          x.clientMessageId === item.clientMessageId
            ? withoutFailure({ ...x, state: "sending" })
            : x,
        ),
      );
      try {
        let result: Awaited<ReturnType<ChatApi["send"]>>;
        if (item.media !== undefined) {
          const upload = api.uploadMedia;
          if (upload === undefined) throw new Error("media unsupported");
          // المعرّفُ نفسُه في كلِّ إعادة ⇒ الخادمُ يُعيدُ الرسالةَ نفسَها ولا يرفعُ مرّتين.
          result = await upload(orderId, item.clientMessageId, {
            kind: item.media.kind,
            blob: item.media.blob,
            durationMs: item.media.durationMs,
          });
        } else {
          result = await api.send(
            orderId,
            item.clientMessageId,
            item.kind === "location" && item.location !== undefined
              ? { kind: "location", location: item.location }
              : item.replyTo === undefined
                ? { kind: "text", text: item.body }
                : { kind: "text", text: item.body, replyToSeq: item.replyTo.seq },
          );
        }
        const confirmed = fromWireMessage(result.message);
        if (item.media?.previewUrl)
          previews.current.set(item.clientMessageId, item.media.previewUrl);
        confirm(confirmed);
        setPending((p) => p.filter((x) => x.clientMessageId !== item.clientMessageId));
      } catch (error) {
        const kind = chatFailureOf(error);
        if (kind === "closed") {
          setPending((p) => p.filter((x) => x.clientMessageId !== item.clientMessageId));
          revoke(item.media?.previewUrl);
          // النصُّ لا يضيعُ بصمت: يعودُ إلى الحقلِ إن كانَ فارغًا، والغرفةُ تُعرَضُ مغلقة.
          if ((item.kind ?? "text") === "text") setDraft((d) => (d.length === 0 ? item.body : d));
          void refresh();
          return;
        }
        const permanent = item.media === undefined ? null : mediaFailureOf(error);
        setPending((p) =>
          p.map((x) =>
            x.clientMessageId === item.clientMessageId
              ? {
                  ...x,
                  state: "failed" as const,
                  ...(permanent === null ? {} : { mediaFailure: permanent }),
                }
              : x,
          ),
        );
      }
    },
    [api, confirm, orderId, refresh],
  );

  const dropPending = (item: PendingMessage) => {
    revoke(item.media?.previewUrl);
    setPending((p) => p.filter((x) => x.clientMessageId !== item.clientMessageId));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text.length === 0 || text.length > MESSAGE_MAX) return;
    const item: PendingMessage = {
      clientMessageId: newClientMessageId(),
      body: text,
      state: "sending",
      ...(replyTo === null
        ? {}
        : {
            replyTo: {
              seq: replyTo.seq,
              mine: replyTo.mine,
              kind: replyTo.kind,
              body: replyTo.body,
            },
          }),
    };
    setPending((p) => [...p, item]);
    setDraft("");
    setReplyTo(null);
    haptic("light");
    nearBottom.current = true;
    void deliver(item);
  };

  const onDraftChange = (value: string) => {
    setDraft(value);
    const now = Date.now();
    if (value.trim().length > 0 && now - lastTypingSent.current >= TYPING_SEND_MS) {
      lastTypingSent.current = now;
      socketRef.current?.sendTyping?.();
    }
  };

  // ── `WR-53` — قائمةُ الرسالة: ردّ · نسخ · حذفٌ لدى الجميع ──────────────
  const openActions = useCallback((message: ChatMessage) => {
    haptic("medium");
    setConfirmingDelete(false);
    setActionFor(message);
  }, []);

  const closeActions = () => {
    setActionFor(null);
    setConfirmingDelete(false);
  };

  useEffect(() => {
    if (actionFor === null || typeof document === "undefined") return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActionFor(null);
        setConfirmingDelete(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [actionFor]);

  const startReply = (message: ChatMessage) => {
    closeActions();
    setReplyTo(message);
    inputRef.current?.focus();
  };

  const copyMessage = async (message: ChatMessage) => {
    closeActions();
    const text =
      message.translation !== null && !originals.has(message.id)
        ? message.translation.text
        : message.body;
    try {
      await globalThis.navigator?.clipboard?.writeText(text);
      setToast(labels.actions?.copied ?? null);
    } catch {
      /* النسخُ غيرُ متاحٍ في هذا المتصفّح — لا شيء */
    }
  };

  const deleteForAll = async (message: ChatMessage) => {
    const remove = api.deleteMessage;
    closeActions();
    if (remove === undefined) return;
    // تفاؤليٌّ: تصيرُ «محذوفةً» فورًا، وتعودُ كما كانت إن رفضَ الخادم.
    const before = snapshotRef.current;
    if (before !== null) {
      const next = {
        ...before,
        messages: applyDeletedSeqs(before.messages, [message.seq]),
      };
      snapshotRef.current = next;
      setSnapshot(next);
    }
    if (replyTo?.id === message.id) setReplyTo(null);
    haptic("light");
    try {
      await remove(orderId, message.id);
    } catch {
      const current = snapshotRef.current;
      if (current !== null) {
        const restored = {
          ...current,
          messages: current.messages.map((m) => (m.id === message.id ? message : m)),
        };
        snapshotRef.current = restored;
        setSnapshot(restored);
      }
      setToast(labels.actions?.deleteFailed ?? null);
    }
  };

  const jumpTo = useCallback((seq: number) => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-seq="${String(seq)}"]`);
    if (list === null || row === null || row === undefined) return;
    // يُمرَّرُ السجلُّ وحدَه — `scrollIntoView` كانَ يُزيحُ الغرفةَ كلَّها فيختفي رأسُها وشريطُ الكتابة.
    const top =
      list.scrollTop +
      (row.getBoundingClientRect().top - list.getBoundingClientRect().top) -
      Math.max(0, (list.clientHeight - row.offsetHeight) / 2);
    if (typeof list.scrollTo === "function") list.scrollTo({ top, behavior: "smooth" });
    else list.scrollTop = top;
    setFlashSeq(seq);
  }, []);

  const startLocation = async () => {
    setMenuOpen(false);
    setLocationDraft({ state: "locating" });
    try {
      const fix = await readFix();
      if (!fix.ok) {
        setLocationDraft({ state: "failed" });
        return;
      }
      setLocationDraft({
        state: "preview",
        location: { lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM ?? null, label: null },
      });
    } catch {
      setLocationDraft({ state: "failed" });
    }
  };

  const sendLocation = (location: ChatLocation) => {
    const item: PendingMessage = {
      clientMessageId: newClientMessageId(),
      body: `${location.lat.toFixed(6)},${location.lng.toFixed(6)}`,
      state: "sending",
      kind: "location",
      location,
    };
    setPending((p) => [...p, item]);
    setLocationDraft({ state: "idle" });
    nearBottom.current = true;
    void deliver(item);
  };

  const sendMedia = (media: PendingMedia) => {
    const item: PendingMessage = {
      clientMessageId: newClientMessageId(),
      body: media.kind === "image" ? "📷" : media.kind === "video" ? "🎬" : "🎤",
      state: "sending",
      kind: media.kind,
      media,
    };
    setPending((p) => [...p, item]);
    nearBottom.current = true;
    void deliver(item);
  };

  const isDriver = snapshot?.myRole === "driver";
  const needsSafetyAck = isDriver && !safetyAcked && labels.driverSafetyGate !== undefined;

  const pickVideo = (acknowledged = false) => {
    setMenuOpen(false);
    if (needsSafetyAck && !acknowledged) {
      setGated("video");
      return;
    }
    videoFileRef.current?.click();
  };

  const onVideoFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    await takeVideoFile(file);
  };

  const takeVideoFile = async (file: File) => {
    const media = snapshotRef.current?.media;
    const maxBytes = media?.videoMaxBytes ?? 0;
    const maxMs = media?.videoMaxMs ?? 0;
    const type = (file.type.split(";")[0] ?? "").trim().toLowerCase();
    if (!(CHAT_VIDEO_TYPES as readonly string[]).includes(type)) {
      setVideoDraft({ state: "failed", reason: "unsupported" });
      return;
    }
    if (maxBytes <= 0 || file.size > maxBytes) {
      setVideoDraft({ state: "failed", reason: "too_large" });
      return;
    }
    setVideoDraft({ state: "preparing" });
    const probed = await probeVideoFile(file);
    if (probed === null) {
      setVideoDraft({ state: "failed", reason: "unsupported" });
      return;
    }
    if (probed.durationMs > maxMs) {
      setVideoDraft({ state: "failed", reason: "too_long" });
      return;
    }
    setVideoDraft({
      state: "preview",
      blob: file,
      url: objectUrl(file),
      durationMs: probed.durationMs,
      width: probed.width,
      height: probed.height,
    });
  };

  const cancelVideo = () => {
    if (videoDraft.state === "preview") revoke(videoDraft.url);
    setVideoDraft({ state: "idle" });
  };

  const sendVideo = () => {
    if (videoDraft.state !== "preview") return;
    sendMedia({
      kind: "video",
      blob: videoDraft.blob,
      previewUrl: videoDraft.url,
      durationMs: videoDraft.durationMs,
      width: videoDraft.width,
      height: videoDraft.height,
    });
    setVideoDraft({ state: "idle" });
  };

  /** `WR-54` — الكاميرا: داخلَ التطبيقِ إن أمكن، وإلّا كاميرا النظام بالضغطةِ نفسِها. */
  const openCamera = (mode: "photo" | "video", acknowledged = false) => {
    setMenuOpen(false);
    if (needsSafetyAck && !acknowledged) {
      setGated(mode === "photo" ? "camera-photo" : "camera-video");
      return;
    }
    const inApp =
      labels.actions !== undefined && (mode === "photo" ? canUseCamera() : canRecordVideo());
    if (inApp) {
      setCameraMode(mode);
      return;
    }
    (mode === "photo" ? photoCaptureRef : videoCaptureRef).current?.click();
  };

  const pickDeviceFile = (acknowledged = false) => {
    setMenuOpen(false);
    if (needsSafetyAck && !acknowledged) {
      setGated("file");
      return;
    }
    deviceFileRef.current?.click();
  };

  const onCameraPhoto = (photo: {
    readonly blob: Blob;
    readonly width: number;
    readonly height: number;
  }) => {
    setCameraMode(null);
    setImageDraft({
      state: "preview",
      blob: photo.blob,
      url: objectUrl(photo.blob),
      width: photo.width,
      height: photo.height,
    });
  };

  const onCameraVideo = (clip: { readonly blob: Blob; readonly durationMs: number }) => {
    setCameraMode(null);
    const media = snapshotRef.current?.media;
    const maxBytes = media?.videoMaxBytes ?? 0;
    if (maxBytes <= 0 || clip.blob.size > maxBytes) {
      setVideoDraft({ state: "failed", reason: "too_large" });
      return;
    }
    setVideoDraft({
      state: "preview",
      blob: clip.blob,
      url: objectUrl(clip.blob),
      durationMs: Math.max(1000, Math.round(clip.durationMs)),
      width: null,
      height: null,
    });
  };

  /** بديلُ الكاميرا داخلَ التطبيق — من داخلِ ضغطةِ المستخدم. */
  const cameraFallback = () => {
    const mode = cameraMode;
    setCameraMode(null);
    (mode === "video" ? videoCaptureRef : photoCaptureRef).current?.click();
  };

  const pickImage = () => {
    setMenuOpen(false);
    if (needsSafetyAck) {
      setGated("image");
      return;
    }
    fileRef.current?.click();
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    await takeImageFile(file);
  };

  /** `WR-54` — ملفٌّ من الجهاز: يُوجَّهُ بنوعِه إلى مسارِ الصورةِ أو الفيديو. */
  const onDeviceFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    const type = file.type.toLowerCase();
    if (type.startsWith("video/")) {
      if (videoOnRef.current) await takeVideoFile(file);
      else setVideoDraft({ state: "failed", reason: "unsupported" });
      return;
    }
    await takeImageFile(file);
  };

  const takeImageFile = async (file: File) => {
    const max = snapshotRef.current?.media.imageMaxBytes ?? 0;
    setImageDraft({ state: "preparing" });
    const prepared = await prepareImage(file, max);
    if (!prepared.ok) {
      setImageDraft({ state: "failed", reason: prepared.reason });
      return;
    }
    setImageDraft({
      state: "preview",
      blob: prepared.blob,
      url: objectUrl(prepared.blob),
      width: prepared.width,
      height: prepared.height,
    });
  };

  const cancelImage = () => {
    if (imageDraft.state === "preview") revoke(imageDraft.url);
    setImageDraft({ state: "idle" });
  };

  const sendImage = () => {
    if (imageDraft.state !== "preview") return;
    sendMedia({
      kind: "image",
      blob: imageDraft.blob,
      previewUrl: imageDraft.url,
      durationMs: null,
      width: imageDraft.width,
      height: imageDraft.height,
    });
    setImageDraft({ state: "idle" });
  };

  const stopVoice = useCallback(async () => {
    const recording = recordingRef.current;
    if (recording === null) return;
    recordingRef.current = null;
    setVoiceDraft({ state: "stopping" });
    try {
      const voice = await recording.stop();
      if (voice.durationMs < VOICE_MIN_MS || voice.blob.size === 0) {
        setVoiceDraft({ state: "failed", reason: "too_short" });
        return;
      }
      setVoiceDraft({ state: "preview", voice, url: objectUrl(voice.blob) });
    } catch {
      setVoiceDraft({ state: "failed", reason: "failed" });
    }
  }, []);

  const startVoice = async (acknowledged = false) => {
    setMenuOpen(false);
    if (needsSafetyAck && !acknowledged) {
      setGated("voice");
      return;
    }
    if (!canRecordVoice()) {
      setVoiceDraft({ state: "failed", reason: "unsupported" });
      return;
    }
    setVoiceDraft({ state: "starting" });
    try {
      const maxMs = Math.max(
        1,
        (snapshotRef.current?.media.voiceMaxMs || 120_000) - recordingHeadroomMs,
      );
      const recording = await startRecording({ maxMs, onAutoStop: () => void stopVoice() });
      recordingRef.current = recording;
      setVoiceDraft({ state: "recording", startedAt: recording.startedAt });
      haptic("medium");
    } catch (error) {
      setVoiceDraft({
        state: "failed",
        reason: error instanceof VoiceStartError ? error.reason : "failed",
      });
    }
  };

  const cancelVoice = () => {
    recordingRef.current?.cancel();
    recordingRef.current = null;
    if (voiceDraft.state === "preview") revoke(voiceDraft.url);
    setVoiceDraft({ state: "idle" });
  };

  /** `WR-53` — «إرسال» أثناءَ التسجيل: يُوقِفُ ويُرسِلُ بضغطةٍ واحدة (كواتساب). */
  const finishAndSendVoice = async () => {
    const recording = recordingRef.current;
    if (recording === null) return;
    recordingRef.current = null;
    setVoiceDraft({ state: "stopping" });
    try {
      const voice = await recording.stop();
      if (voice.durationMs < VOICE_MIN_MS || voice.blob.size === 0) {
        setVoiceDraft({ state: "failed", reason: "too_short" });
        return;
      }
      haptic("light");
      sendMedia({
        kind: "voice",
        blob: voice.blob,
        previewUrl: objectUrl(voice.blob),
        durationMs: voice.durationMs,
        width: null,
        height: null,
      });
      setVoiceDraft({ state: "idle" });
    } catch {
      setVoiceDraft({ state: "failed", reason: "failed" });
    }
  };

  const sendVoice = () => {
    if (voiceDraft.state !== "preview") return;
    sendMedia({
      kind: "voice",
      blob: voiceDraft.voice.blob,
      previewUrl: voiceDraft.url,
      durationMs: voiceDraft.voice.durationMs,
      width: null,
      height: null,
    });
    setVoiceDraft({ state: "idle" });
  };

  const confirmSafety = () => {
    const action = gated;
    setSafetyAcked(true);
    setGated(null);
    // الإقرارُ فعلُ المستخدمِ نفسُه، فيمضي ما طلبَه مباشرةً (لا ضغطةَ ثالثةَ تُطيلُ النظرَ للشاشة).
    if (action === "image") fileRef.current?.click();
    if (action === "voice") void startVoice(true);
    if (action === "video") pickVideo(true);
    if (action === "camera-photo") openCamera("photo", true);
    if (action === "camera-video") openCamera("video", true);
    if (action === "file") pickDeviceFile(true);
  };

  const toggleOriginal = useCallback(
    (id: string) =>
      setOriginals((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  const locationCard = useCallback(
    (location: ChatLocation) => (
      <span className="ocht__loc">
        <span className="ocht__loc-title">{location.label ?? labels.locationMessage}</span>
        <span className="ocht__loc-coords" dir="ltr">
          {`${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`}
        </span>
        {location.accuracyM !== null ? (
          <span className="ocht__loc-acc">
            {labels.accuracy.replace("{value}", String(Math.round(location.accuracyM)))}
          </span>
        ) : null}
        {typeof location.mapsUrl === "string" ? (
          <button
            type="button"
            className="ocht__loc-open"
            onClick={() => {
              const url = location.mapsUrl;
              if (typeof url === "string") void openLink(url);
            }}
          >
            {labels.openInMaps}
          </button>
        ) : null}
      </span>
    ),
    [labels, openLink],
  );

  const counterpartName = snapshot?.counterpartFirstName ?? labels.counterpart;
  const callsOn =
    labels.call !== undefined && snapshot?.callsEnabled === true && snapshot.writable === true;
  const call = useOrderCall({
    orderId,
    enabled: callsOn,
    myRole: snapshot?.myRole ?? null,
    counterpartName,
    labels: labels.call ?? EMPTY_CALL_LABELS,
    api: callApi,
    bus: callBus,
    ...(callPorts === undefined ? {} : { ports: callPorts }),
    ...(callsSupportedProbe === undefined ? {} : { supported: callsSupportedProbe }),
  });

  // `WR-52` — زرُّ رجوعِ تيليجرام يُغلِقُ الغرفةَ أوّلاً ولا يغادرُ الشاشة.
  // `WR-54` — والرجوعُ يُغلِقُ الأعلى أوّلاً: الكاميرا، ثمَّ ورقةُ المرفقات، ثمَّ الغرفة.
  const close = useCallback(() => {
    if (cameraMode !== null) {
      setCameraMode(null);
      return;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    setOpen(false);
  }, [cameraMode, menuOpen]);
  useBackOverride(open, close);

  // الغرفةُ بملءِ الشاشةِ تُرسَمُ في `body` بعدَ التركيب (لا `transform` من الحاضنةِ يحبسُها)،
  // وفي الرسمِ الأوّلِ (والخادمِ والاختبار) في مكانِها.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof document !== "undefined" && document.body !== null) setPortalTarget(document.body);
  }, []);

  // لا غرفةَ لهذا الطلب (لم يُسنَدْ بعدُ أو انقضت النافذة): لا بطاقةَ ألبتّة.
  // `WR-72` — والمباشرةُ تختفي كذلك وإن كانت مفتوحة: الجوابُ نفسُه لغرفةٍ لا وجودَ لها.
  if (chatHidden(failure, snapshot !== null, goneWhenNotFound)) return null;

  const unread = snapshot?.unread ?? 0;
  const panelId = `${baseId}-panel`;
  const writable = snapshot?.writable === true;
  const mediaOn = writable && snapshot?.media.enabled === true && api.uploadMedia !== undefined;
  const voiceOn = mediaOn && canRecordVoice();
  const videoOn =
    mediaOn && (snapshot?.media.videoMaxBytes ?? 0) > 0 && labels.attachVideo !== undefined;
  videoOnRef.current = videoOn;
  const composing = voiceDraft.state === "idle" || voiceDraft.state === "failed";
  const showMic = voiceOn && draft.trim().length === 0;
  const recordingElapsed =
    voiceDraft.state === "recording" ? Math.max(0, Date.now() - voiceDraft.startedAt) : 0;

  const callButton = callsOn ? (
    <button
      type="button"
      className="ocht__call"
      aria-label={labels.call?.call}
      title={labels.call?.call}
      disabled={call.phase.phase !== "idle"}
      onClick={call.start}
    >
      <PhoneIcon />
    </button>
  ) : null;

  const lastPreview = lastMessage === undefined ? null : previewOf(lastMessage, labels);
  const acts = labels.actions;
  const deleteWindow = snapshot?.deleteWindowSeconds ?? 0;
  const online = peerActive ?? snapshot?.counterpartActive ?? false;
  const recordingNow =
    voiceDraft.state === "starting" ||
    voiceDraft.state === "recording" ||
    voiceDraft.state === "stopping";
  const mediaPreview =
    imageDraft.state === "preview" || imageDraft.state === "preparing"
      ? "image"
      : videoDraft.state === "preview" || videoDraft.state === "preparing"
        ? "video"
        : null;

  const sheet = open ? (
    <div
      id={panelId}
      className="ocht__panel ocht__sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${baseId}-head`}
    >
      <header className="ocht__head">
        <button
          type="button"
          className="ocht__back"
          aria-label={labels.back ?? labels.hide}
          onClick={close}
        >
          <BackIcon />
        </button>
        <span className={`ocht__avatar${online ? " ocht__avatar--online" : ""}`} aria-hidden="true">
          {counterpartName.slice(0, 1)}
        </span>
        <span className="ocht__head-text">
          <span id={`${baseId}-head`} className="ocht__head-name" dir="auto">
            <span className="ocht__sr">{labels.counterpart}: </span>
            {snapshot?.counterpartFirstName ?? "—"}
          </span>
          {peerTyping && acts !== undefined ? (
            <span className="ocht__head-status ocht__head-typing" aria-live="polite">
              <span className="ocht__typing-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              {acts.typing}
            </span>
          ) : (
            <span className="ocht__head-status ocht__status">
              {online && acts !== undefined ? (
                <span className="ocht__online">{acts.online} · </span>
              ) : null}
              {headStatus ?? `${labels.status}: ${statusText}`}
            </span>
          )}
        </span>
        {callButton}
      </header>

      <div className="ocht__banners">
        {/* التنبيهُ يظهرُ لحظةَ الفتح (قبلَ أوّلِ قراءةٍ أيضاً) — النصوصُ تمرُّ من شاشةِ السائقِ وحدَها. */}
        {(snapshot === null || isDriver) &&
        !safetyDismissed &&
        labels.driverSafetyNotice !== undefined ? (
          <p className="ocht__safety" role="note">
            <span>{labels.driverSafetyNotice}</span>
            <button type="button" className="ocht__retry" onClick={() => setSafetyDismissed(true)}>
              {labels.driverSafetyDismiss ?? labels.hide}
            </button>
          </p>
        ) : null}
        {snapshot !== null &&
        chatOfferLine(labels, snapshot.offerMode, snapshot.offerSar) !== null ? (
          <p className="ocht__offer">
            {chatOfferLine(labels, snapshot.offerMode, snapshot.offerSar)}
          </p>
        ) : null}
        {snapshot?.translationActive === true ? (
          <p className="ocht__offer ocht__privacy">{labels.translationNotice}</p>
        ) : null}

        {failure === "session" ? (
          <p className="ocht__notice" role="alert">
            {labels.unavailable}
          </p>
        ) : null}
        {failure === "network" || failure === "rejected" ? (
          <p className="ocht__notice" role="alert">
            {labels.loadFailed}{" "}
            <button type="button" className="ocht__retry" onClick={() => void refresh()}>
              {labels.retry}
            </button>
          </p>
        ) : null}

        {live ? null : (
          <button type="button" className="ocht__refresh" onClick={() => void refresh()}>
            {labels.refresh}
          </button>
        )}
      </div>

      <div className="ocht__scroll">
        <ol ref={listRef} className="ocht__list" aria-live="polite" onScroll={onListScroll}>
          {snapshot?.hasOlder === true && api.fetchBefore !== undefined ? (
            <li className="ocht__older">
              <button
                type="button"
                className="ocht__older-btn"
                disabled={olderState === "loading"}
                onClick={() => void loadOlder()}
              >
                {olderState === "loading" ? labels.loadingOlder : labels.loadOlder}
              </button>
              {olderState === "failed" ? (
                <span className="ocht__media-note">{labels.loadFailed}</span>
              ) : null}
            </li>
          ) : null}
          {snapshot !== null && snapshot.messages.length === 0 && pending.length === 0 ? (
            <li className="ocht__empty">{labels.empty}</li>
          ) : null}
          {(snapshot?.messages ?? []).flatMap((m, index, all) => {
            const previous = index > 0 ? all[index - 1] : undefined;
            const day = dayKeyOf(m.createdAt);
            const rows: ReactNode[] = [];
            if (
              labels.today !== undefined &&
              (previous === undefined || dayKeyOf(previous.createdAt) !== day)
            ) {
              rows.push(
                <li key={`day-${day}`} className="ocht__day" aria-hidden="false">
                  <span>{dayLabelOf(m.createdAt, labels)}</span>
                </li>,
              );
            }
            rows.push(
              <MessageRow
                key={m.id}
                grouped={continuesGroup(previous, m)}
                message={m}
                seen={m.mine && snapshot !== null && m.seq <= snapshot.counterpartLastReadSeq}
                showingOriginal={originals.has(m.id)}
                localUrl={
                  m.mine && m.clientMessageId !== null
                    ? (previews.current.get(m.clientMessageId) ?? null)
                    : null
                }
                labels={labels}
                getLink={getLink}
                onToggleOriginal={toggleOriginal}
                renderLocation={locationCard}
                {...(acts === undefined ? {} : { onAction: openActions, onJump: jumpTo })}
                flash={flashSeq === m.seq}
              />,
            );
            return rows;
          })}
          {pending.map((p) => (
            <li
              key={p.clientMessageId}
              className={`ocht__msg ocht__msg--mine ocht__msg--pending${p.media ? " ocht__msg--media" : ""}`}
            >
              {p.replyTo === undefined ? null : (
                <span className={`ocht__quote${p.replyTo.mine ? " ocht__quote--mine" : ""}`}>
                  <span className="ocht__quote-who">
                    {p.replyTo.mine ? (acts?.you ?? "") : labels.counterpart}
                  </span>
                  <span className="ocht__quote-text" dir="auto">
                    {snippetOf(p.replyTo, labels)}
                  </span>
                </span>
              )}
              {p.kind === "location" && p.location !== undefined ? (
                locationCard(p.location)
              ) : p.media?.kind === "image" ? (
                <ChatImage
                  attachment={null}
                  localUrl={p.media.previewUrl}
                  getLink={null}
                  labels={labels}
                />
              ) : p.media?.kind === "video" ? (
                <ChatVideo
                  attachment={null}
                  localUrl={p.media.previewUrl}
                  durationMs={p.media.durationMs}
                  getLink={null}
                  labels={labels}
                />
              ) : p.media?.kind === "voice" ? (
                <ChatVoice
                  attachment={null}
                  localUrl={p.media.previewUrl}
                  durationMs={p.media.durationMs}
                  getLink={null}
                  labels={labels}
                />
              ) : (
                <span className="ocht__body" dir="auto">
                  {p.body}
                </span>
              )}
              <span className="ocht__time" role="status">
                {p.state === "sending"
                  ? labels.sending
                  : p.mediaFailure !== undefined
                    ? mediaFailureMessage(labels, p.mediaFailure)
                    : labels.failed}
                {p.state === "failed" && p.mediaFailure === undefined ? (
                  <button type="button" className="ocht__retry" onClick={() => void deliver(p)}>
                    {labels.retry}
                  </button>
                ) : null}
                {p.state === "failed" && p.media !== undefined ? (
                  <button type="button" className="ocht__retry" onClick={() => dropPending(p)}>
                    {labels.remove}
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
        {unseenBelow > 0 || awayFromBottom ? (
          <button
            type="button"
            className="ocht__jump"
            aria-label={acts?.jumpDown ?? labels.newMessages}
            onClick={jumpToBottom}
          >
            <ChevronDownIcon />
            {unseenBelow > 0 ? (
              <span className="ocht__jump-count">
                <span className="ocht__sr">{labels.newMessages} </span>
                {String(unseenBelow)}
              </span>
            ) : null}
          </button>
        ) : null}
        {toast !== null ? (
          <p className="ocht__toast" role="status">
            {toast}
          </p>
        ) : null}
      </div>

      <div className="ocht__dock">
        {gated !== null ? (
          <div className="ocht__draft ocht__draft--safety" role="alertdialog" aria-live="assertive">
            <p>{labels.driverSafetyGate}</p>
            <div className="ocht__draft-actions">
              <button type="button" className="ocht__send" onClick={confirmSafety}>
                {labels.driverSafetyConfirm}
              </button>
              <button type="button" className="ocht__ghost" onClick={() => setGated(null)}>
                {labels.cancel}
              </button>
            </div>
          </div>
        ) : null}

        {writable && locationDraft.state !== "idle" ? (
          <div className="ocht__locdraft ocht__draft" role="status">
            {locationDraft.state === "locating" ? <p>{labels.locating}</p> : null}
            {locationDraft.state === "failed" ? (
              <p>
                {labels.locationFailed}{" "}
                <button type="button" className="ocht__retry" onClick={() => void startLocation()}>
                  {labels.retry}
                </button>
              </p>
            ) : null}
            {locationDraft.state === "preview" ? (
              <>
                <p className="ocht__locdraft-title">{labels.locationPreview}</p>
                {locationCard(locationDraft.location)}
              </>
            ) : null}
            <div className="ocht__draft-actions">
              {locationDraft.state === "preview" ? (
                <button
                  type="button"
                  className="ocht__send"
                  onClick={() => sendLocation(locationDraft.location)}
                >
                  {labels.sendLocation}
                </button>
              ) : null}
              {locationDraft.state !== "locating" ? (
                <button
                  type="button"
                  className="ocht__ghost"
                  onClick={() => setLocationDraft({ state: "idle" })}
                >
                  {labels.cancel}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {writable && imageDraft.state === "failed" ? (
          <div className="ocht__draft" role="alert">
            <p>
              {imageDraft.reason === "too_large" ? labels.mediaTooLarge : labels.mediaUnsupported}
            </p>
            <div className="ocht__draft-actions">
              <button type="button" className="ocht__ghost" onClick={cancelImage}>
                {labels.cancel}
              </button>
            </div>
          </div>
        ) : null}

        {writable && videoDraft.state === "failed" ? (
          <div className="ocht__draft" role="alert">
            <p>
              {videoDraft.reason === "too_large"
                ? labels.mediaTooLarge
                : videoDraft.reason === "too_long"
                  ? (labels.videoTooLong ?? labels.mediaTooLarge).replace(
                      "{max}",
                      formatDuration(snapshot?.media.videoMaxMs ?? 0),
                    )
                  : labels.mediaUnsupported}
            </p>
            <div className="ocht__draft-actions">
              <button type="button" className="ocht__ghost" onClick={cancelVideo}>
                {labels.cancel}
              </button>
            </div>
          </div>
        ) : null}

        {writable && voiceDraft.state === "failed" ? (
          <div className="ocht__draft" role="alert">
            <p>{micMessage(labels, voiceDraft.reason)}</p>
            <div className="ocht__draft-actions">
              <button type="button" className="ocht__ghost" onClick={cancelVoice}>
                {labels.cancel}
              </button>
            </div>
          </div>
        ) : null}

        {writable && replyTo !== null && acts !== undefined ? (
          <div className="ocht__replybar">
            <ReplyIcon />
            <button
              type="button"
              className="ocht__replybar-ref"
              onClick={() => jumpTo(replyTo.seq)}
            >
              <span className="ocht__quote-who">
                {acts.replyingTo} {replyTo.mine ? acts.you : counterpartName}
              </span>
              <span className="ocht__quote-text" dir="auto">
                {snippetOf(replyTo, labels)}
              </span>
            </button>
            <button
              type="button"
              className="ocht__icon-btn"
              aria-label={acts.cancelReply}
              onClick={() => setReplyTo(null)}
            >
              <CloseIcon />
            </button>
          </div>
        ) : null}

        {snapshot !== null && !snapshot.writable ? (
          <p className="ocht__notice ocht__closed">{closedText ?? labels.closed}</p>
        ) : recordingNow ? (
          // `WR-53` — شريطُ التسجيلِ مكانَ الحقلِ وفي الشاشةِ دائمًا: حذفٌ · مؤقّتٌ · إيقافٌ للاستماع · إرسالٌ مباشر.
          <div className="ocht__recorder" role="status" aria-live="polite">
            <button
              type="button"
              className="ocht__icon-btn ocht__icon-btn--danger"
              aria-label={acts?.deleteRecording ?? labels.cancelRecording}
              title={acts?.deleteRecording ?? labels.cancelRecording}
              onClick={cancelVoice}
            >
              <TrashIcon />
            </button>
            <span className="ocht__rec-meter">
              <span className="ocht__rec-dot" aria-hidden="true" />
              <span className="ocht__rec-time" dir="ltr">
                {voiceDraft.state === "starting" ? "…" : formatDuration(recordingElapsed)}
              </span>
              <span className="ocht__rec-label">
                {voiceDraft.state === "starting"
                  ? labels.mediaLoading
                  : labels.recording.replace("{time}", "").trim()}
              </span>
              <span className="ocht__rec-wave" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
                <span />
              </span>
            </span>
            <button
              type="button"
              className="ocht__icon-btn"
              aria-label={acts?.stopAndListen ?? labels.stopRecording}
              title={acts?.stopAndListen ?? labels.stopRecording}
              disabled={voiceDraft.state !== "recording"}
              onClick={() => void stopVoice()}
            >
              <StopIcon />
            </button>
            <button
              type="button"
              className="ocht__fab"
              aria-label={labels.sendVoice}
              title={labels.sendVoice}
              disabled={voiceDraft.state !== "recording"}
              onClick={() => void finishAndSendVoice()}
            >
              <SendIcon />
            </button>
          </div>
        ) : writable && voiceDraft.state === "preview" ? (
          <fieldset className="ocht__voicebar">
            <legend className="ocht__sr">{labels.voicePreview}</legend>
            <button
              type="button"
              className="ocht__icon-btn ocht__icon-btn--danger"
              aria-label={acts?.deleteRecording ?? labels.cancel}
              title={acts?.deleteRecording ?? labels.cancel}
              onClick={cancelVoice}
            >
              <TrashIcon />
            </button>
            <ChatVoice
              attachment={null}
              localUrl={voiceDraft.url}
              durationMs={voiceDraft.voice.durationMs}
              getLink={null}
              labels={labels}
            />
            <button
              type="button"
              className="ocht__fab"
              aria-label={labels.sendVoice}
              title={labels.sendVoice}
              onClick={sendVoice}
            >
              <SendIcon />
            </button>
          </fieldset>
        ) : (
          <form className="ocht__form" onSubmit={onSubmit}>
            <div className="ocht__attach-wrap">
              <button
                type="button"
                className="ocht__attach"
                aria-label={mediaOn ? labels.attach : labels.shareLocation}
                title={mediaOn ? labels.attach : labels.shareLocation}
                aria-expanded={mediaOn ? menuOpen : undefined}
                disabled={snapshot === null || locationDraft.state === "locating" || !composing}
                onClick={() => (mediaOn ? setMenuOpen((v) => !v) : void startLocation())}
              >
                {mediaOn ? <AttachIcon /> : <PinIcon />}
              </button>
            </div>
            {mediaOn ? (
              <input
                ref={fileRef}
                className="ocht__file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => void onFile(event)}
              />
            ) : null}
            {videoOn ? (
              <input
                ref={videoFileRef}
                className="ocht__file"
                type="file"
                accept={CHAT_VIDEO_TYPES.join(",")}
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => void onVideoFile(event)}
              />
            ) : null}
            {/* `WR-54` — كاميرا النظامِ بديلاً، وملفٌّ من الجهاز. */}
            {mediaOn ? (
              <input
                ref={photoCaptureRef}
                className="ocht__file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => void onFile(event)}
              />
            ) : null}
            {videoOn ? (
              <input
                ref={videoCaptureRef}
                className="ocht__file"
                type="file"
                accept={CHAT_VIDEO_TYPES.join(",")}
                capture="environment"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => void onVideoFile(event)}
              />
            ) : null}
            {mediaOn ? (
              <input
                ref={deviceFileRef}
                className="ocht__file"
                type="file"
                accept={DEVICE_FILE_TYPES}
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => void onDeviceFile(event)}
              />
            ) : null}
            <textarea
              ref={inputRef}
              className="ocht__input"
              value={draft}
              maxLength={MESSAGE_MAX}
              rows={1}
              dir="auto"
              aria-label={labels.placeholder}
              placeholder={labels.placeholder}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                // Enter يُرسِلُ على الحاسوب، وShift+Enter سطرٌ جديد؛ وفي الجوّالِ Enter سطرٌ جديد.
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  finePointer()
                ) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              disabled={snapshot === null}
            />
            {showMic ? (
              <button
                type="button"
                className="ocht__send ocht__mic"
                aria-label={labels.recordVoice}
                title={labels.recordVoice}
                disabled={!composing}
                onClick={() => void startVoice()}
              >
                <MicIcon />
              </button>
            ) : (
              <button
                type="submit"
                disabled={snapshot === null || draft.trim().length === 0}
                className="ocht__send"
                aria-label={labels.send}
                title={labels.send}
              >
                <SendIcon />
                <span className="ocht__sr">{labels.send}</span>
              </button>
            )}
          </form>
        )}
      </div>

      {/* `WR-53` — معاينةُ الصورةِ والفيديو بملءِ الغرفة، وزرُّ الإرسالِ ظاهرٌ دائمًا. */}
      {writable && mediaPreview !== null ? (
        <div
          className="ocht__preview"
          role="dialog"
          aria-modal="true"
          aria-label={mediaPreview === "image" ? labels.imagePreview : labels.videoPreview}
        >
          <div className="ocht__preview-bar">
            <button
              type="button"
              className="ocht__icon-btn ocht__icon-btn--light"
              aria-label={labels.cancel}
              onClick={mediaPreview === "image" ? cancelImage : cancelVideo}
            >
              <CloseIcon />
            </button>
            <span className="ocht__preview-title">
              {mediaPreview === "image" ? labels.imagePreview : labels.videoPreview}
            </span>
          </div>
          <div className="ocht__preview-stage">
            {imageDraft.state === "preparing" ? <p>{labels.preparingImage}</p> : null}
            {videoDraft.state === "preparing" ? <p>{labels.preparingVideo}</p> : null}
            {imageDraft.state === "preview" && imageDraft.url !== null ? (
              <img className="ocht__draft-img" src={imageDraft.url} alt={labels.imagePreview} />
            ) : null}
            {videoDraft.state === "preview" ? (
              <ChatVideo
                attachment={null}
                localUrl={videoDraft.url}
                durationMs={videoDraft.durationMs}
                getLink={null}
                labels={labels}
              />
            ) : null}
          </div>
          <div className="ocht__preview-foot">
            <button
              type="button"
              className="ocht__fab ocht__fab--lg"
              aria-label={mediaPreview === "image" ? labels.sendImage : labels.sendVideo}
              title={mediaPreview === "image" ? labels.sendImage : labels.sendVideo}
              disabled={imageDraft.state === "preparing" || videoDraft.state === "preparing"}
              onClick={mediaPreview === "image" ? sendImage : sendVideo}
            >
              <SendIcon />
            </button>
          </div>
        </div>
      ) : null}

      {/*
        `WR-54` (ADR 0316) — ورقةُ المرفقاتِ من أسفلِ الشاشة: كانت قائمةً منسدلةً داخلَ الحوضِ السفليِّ
        (`overflow-y: auto`) فقُصَّت ولم يظهر منها إلّا طرفُها. صارت طبقةً في الغرفةِ نفسِها فوقَ كلِّ شيء.
      */}
      {mediaOn && menuOpen ? (
        <div className="ocht__attach-layer">
          <button
            type="button"
            className="ocht__actions-backdrop"
            aria-label={labels.cancel}
            onClick={() => setMenuOpen(false)}
          />
          <div
            className="ocht__attach-sheet"
            role="menu"
            aria-label={acts?.attachTitle ?? labels.attach}
          >
            <span className="ocht__attach-grip" aria-hidden="true" />
            <p className="ocht__attach-title">{acts?.attachTitle ?? labels.attach}</p>
            <div className="ocht__attach-grid">
              <button
                type="button"
                role="menuitem"
                className="ocht__attach-option"
                onClick={() => openCamera("photo")}
              >
                <span className="ocht__menu-icon ocht__menu-icon--camera">
                  <CameraIcon />
                </span>
                <span className="ocht__attach-label">
                  {acts?.cameraPhoto ?? labels.attachImage}
                </span>
              </button>
              {videoOn ? (
                <button
                  type="button"
                  role="menuitem"
                  className="ocht__attach-option"
                  onClick={() => openCamera("video")}
                >
                  <span className="ocht__menu-icon ocht__menu-icon--record">
                    <RecordVideoIcon />
                  </span>
                  <span className="ocht__attach-label">
                    {acts?.cameraVideo ?? labels.attachVideo}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="ocht__attach-option"
                onClick={pickImage}
              >
                <span className="ocht__menu-icon ocht__menu-icon--image">
                  <ImageIcon />
                </span>
                <span className="ocht__attach-label">
                  {acts?.galleryImage ?? labels.attachImage}
                </span>
              </button>
              {videoOn ? (
                <button
                  type="button"
                  role="menuitem"
                  className="ocht__attach-option"
                  onClick={() => pickVideo()}
                >
                  <span className="ocht__menu-icon ocht__menu-icon--video">
                    <VideoIcon />
                  </span>
                  <span className="ocht__attach-label">
                    {acts?.galleryVideo ?? labels.attachVideo}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="ocht__attach-option"
                onClick={() => pickDeviceFile()}
              >
                <span className="ocht__menu-icon ocht__menu-icon--file">
                  <FileIcon />
                </span>
                <span className="ocht__attach-label">{acts?.deviceFile ?? labels.attach}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="ocht__attach-option"
                onClick={() => void startLocation()}
              >
                <span className="ocht__menu-icon ocht__menu-icon--loc">
                  <PinIcon />
                </span>
                <span className="ocht__attach-label">{labels.shareLocation}</span>
              </button>
            </div>
            <button
              type="button"
              className="ocht__attach-cancel"
              onClick={() => setMenuOpen(false)}
            >
              {labels.cancel}
            </button>
          </div>
        </div>
      ) : null}

      {cameraMode !== null && acts !== undefined ? (
        <ChatCamera
          mode={cameraMode}
          labels={cameraLabelsOf(acts)}
          imageMaxBytes={snapshot?.media.imageMaxBytes ?? 0}
          videoMaxBytes={snapshot?.media.videoMaxBytes ?? 0}
          videoMaxMs={snapshot?.media.videoMaxMs ?? 0}
          {...(recordingHeadroomMs > 0
            ? {
                recordMaxMs: Math.max(1, (snapshot?.media.videoMaxMs ?? 0) - recordingHeadroomMs),
              }
            : {})}
          onPhoto={onCameraPhoto}
          onVideo={onCameraVideo}
          onClose={() => setCameraMode(null)}
          onFallback={cameraFallback}
          {...(openCameraStream === undefined ? {} : { openStream: openCameraStream })}
        />
      ) : null}

      {/* `WR-53` — قائمةُ الرسالة: ردّ · نسخ · حذفٌ لدى الجميع (بتأكيد). */}
      {actionFor !== null && acts !== undefined ? (
        <div className="ocht__actions-layer">
          <button
            type="button"
            className="ocht__actions-backdrop"
            aria-label={labels.cancel}
            onClick={closeActions}
          />
          <div className="ocht__actions" role="menu" aria-label={acts.messageActions}>
            <p className="ocht__actions-preview" dir="auto">
              {snippetOf(actionFor, labels)}
            </p>
            {confirmingDelete ? (
              <>
                <p className="ocht__actions-confirm">{acts.deleteConfirm}</p>
                <button
                  type="button"
                  role="menuitem"
                  className="ocht__action ocht__action--danger"
                  onClick={() => void deleteForAll(actionFor)}
                >
                  <TrashIcon />
                  {acts.deleteForAll}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="ocht__action"
                  onClick={closeActions}
                >
                  <CloseIcon />
                  {labels.cancel}
                </button>
              </>
            ) : (
              <>
                {writable && actionFor.kind !== "call" ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="ocht__action"
                    onClick={() => startReply(actionFor)}
                  >
                    <ReplyIcon />
                    {acts.reply}
                  </button>
                ) : null}
                {actionFor.kind === "text" ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="ocht__action"
                    onClick={() => void copyMessage(actionFor)}
                  >
                    <CopyIcon />
                    {acts.copy}
                  </button>
                ) : null}
                {api.deleteMessage !== undefined && canDeleteForAll(actionFor, deleteWindow) ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="ocht__action ocht__action--danger"
                    onClick={() => setConfirmingDelete(true)}
                  >
                    <TrashIcon />
                    {acts.deleteForAll}
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className="ocht__action"
                  onClick={closeActions}
                >
                  <CloseIcon />
                  {labels.cancel}
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  ) : null;

  // `WR-54` — رسالةٌ لم تُقرأ تُرى على الزرِّ نفسِه لا في الإشعارِ وحدَه: لونٌ أوضح، وسطرُ «N رسائل
  // جديدة»، ونقطةٌ تنبض — وعلامةٌ يلتقطُها الدليلُ الهادئُ فيشيرُ إليه إن لم يلتفتْ إليه المستخدم.
  const hasUnread = unread > 0 && !open;
  const nudge =
    hasUnread && nudgeLabel !== undefined
      ? {
          "data-nudge": `chat-${orderId}`,
          "data-nudge-kind": "attention",
          "data-nudge-label": nudgeLabel,
        }
      : {};
  return (
    <section
      className={`ocht${hasUnread ? " ocht--unread" : ""}`}
      aria-labelledby={`${baseId}-title`}
    >
      <div className="ocht__launcher">
        <button
          type="button"
          className="ocht__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          {...nudge}
        >
          <span className="ocht__launcher-icon" aria-hidden="true">
            💬{hasUnread ? <span className="ocht__launcher-dot" /> : null}
          </span>
          <span className="ocht__launcher-text">
            <span id={`${baseId}-title`} className="ocht__title">
              {labels.title}
            </span>
            {hasUnread && acts !== undefined ? (
              <span className="ocht__launcher-new" role="status">
                {acts.newMessagesCount.replace("{count}", String(unread))}
                {lastPreview !== null && lastMessage?.mine !== true ? (
                  <span className="ocht__launcher-last" dir="auto">
                    {lastPreview}
                  </span>
                ) : (
                  <span className="ocht__launcher-last">{acts.tapToRead}</span>
                )}
              </span>
            ) : lastPreview !== null ? (
              <span className="ocht__launcher-last" dir="auto">
                {lastPreview}
              </span>
            ) : null}
          </span>
          {unread > 0 && !open ? (
            <span className="ocht__badge">
              <span className="ocht__sr">{labels.unread}: </span>
              {String(unread)}
            </span>
          ) : null}
          <span className="ocht__toggle-hint">{open ? labels.hide : labels.open}</span>
        </button>
        {callButton}
      </div>

      {sheet !== null && portalTarget !== null ? createPortal(sheet, portalTarget) : sheet}
      {portalTarget !== null && call.overlay !== null
        ? createPortal(call.overlay, portalTarget)
        : call.overlay}
    </section>
  );
}

const EMPTY_CALL_LABELS: CallLabels = {
  call: "",
  calling: "",
  incoming: "",
  answer: "",
  decline: "",
  hangup: "",
  mute: "",
  unmute: "",
  connecting: "",
  ended: "",
  noAnswer: "",
  busy: "",
  failed: "",
  micDenied: "",
  unsupported: "",
  relay: "",
  lineCompleted: "",
  lineMissedMine: "",
  lineMissedTheirs: "",
  lineDeclined: "",
  lineFailed: "",
};

/** `WR-54` — نصوصُ شاشةِ الكاميرا من نصوصِ `actions`. */
function cameraLabelsOf(acts: ChatActionLabels): ChatCameraLabels {
  return {
    title: acts.cameraTitle,
    close: acts.cameraClose,
    switchCamera: acts.switchCamera,
    takePhoto: acts.takePhoto,
    startVideo: acts.startVideo,
    stopVideo: acts.stopVideo,
    starting: acts.cameraStarting,
    denied: acts.cameraDenied,
    unsupported: acts.cameraUnsupported,
    noDevice: acts.cameraNoDevice,
    failed: acts.cameraFailed,
    useSystemCamera: acts.useSystemCamera,
  };
}

/** سطرُ آخرِ رسالةٍ في زرِّ المحادثة — لا نصَّ لوسيط، ورمزُه بدلَه. */
function previewOf(m: ChatMessage, labels: OrderChatLabels): string {
  const prefix = m.mine ? "✓ " : "";
  if (m.kind === "image") return `${prefix}📷 ${labels.imageMessage}`;
  if (m.kind === "voice") return `${prefix}🎤 ${labels.voiceMessage}`;
  if (m.kind === "video") return `${prefix}🎬 ${labels.videoMessage}`;
  if (m.kind === "location") return `${prefix}📍 ${labels.locationMessage}`;
  if (m.kind === "call") {
    return labels.call === undefined
      ? m.body
      : `📞 ${callLineText(labels.call, callLineOf(m.body), m.mine)}`;
  }
  const text = m.translation?.text ?? m.body;
  return `${prefix}${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
}
