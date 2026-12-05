/**
 * الغرض: `WR-54` (ADR 0316) — الكاميرا داخلَ المحادثة: التقاطُ صورةٍ أو تصويرُ مقطعٍ من الكاميرا
 *   الحيّةِ بلا مغادرةِ التطبيق.
 *
 * لماذا داخلَ التطبيقِ لا `<input capture>` وحدَه: عارضُ الويبِ في تيليجرام (Android خاصّةً) قد يتجاهلُ
 *   خاصّيّةَ `capture` فيفتحُ مديرَ الملفّاتِ بدلَ الكاميرا — وهذا ما رآه المالك («ليس فقط الملفّاتِ التي
 *   في الجهاز»). أمّا `getUserMedia` فهوَ الطريقُ نفسُه الذي يعملُ به تسجيلُ الصوتِ اليومَ، فإن عملَ
 *   الميكروفونُ عملت الكاميرا. وإن تعذّرَ (إذنٌ مرفوضٌ أو متصفّحٌ لا يدعم) تعرضُ الواجهةُ زرَّ «كاميرا
 *   الجهاز» (`<input capture>`) بضغطةٍ من المستخدمِ نفسِه — فالمتصفّحُ لا يفتحُ ملفّاً بلا ضغطة.
 *
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 *
 * لا يُحفَظُ شيءٌ في الجهاز: البايتاتُ في الذاكرةِ حتّى تُرسَلَ أو تُلغى، والبثُّ يُطفأُ عندَ الإغلاق.
 */

import { CHAT_IMAGE_MAX_SIDE, CHAT_IMAGE_QUALITY, fitWithin } from "./chat-media-capture.ts";

export type CameraFacing = "environment" | "user";
export type CameraFailure = "denied" | "unsupported" | "no_device" | "failed";

interface CameraGlobals {
  readonly MediaRecorder?: {
    isTypeSupported?: (type: string) => boolean;
  };
  readonly navigator?: {
    readonly mediaDevices?: { getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream> };
  };
}

/** ترتيبُ التفضيل: MP4 (Safari/iOS) ثمَّ WebM (Chrome/Android). والخادمُ يقبلُهما ويفحصُ البايتات. */
export const VIDEO_MIME_CANDIDATES = [
  "video/mp4",
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm",
] as const;

/** معدّلٌ يُبقي دقيقةً قرابةَ 10MB — مقطعٌ للمحادثةِ لا فيلم. */
export const CAMERA_VIDEO_BITS_PER_SECOND = 1_200_000;
export const CAMERA_AUDIO_BITS_PER_SECOND = 64_000;

export function cameraSupported(env: CameraGlobals = globalThis as CameraGlobals): boolean {
  return typeof env.navigator?.mediaDevices?.getUserMedia === "function";
}

export function pickVideoMime(env: CameraGlobals = globalThis as CameraGlobals): string | null {
  const probe = env.MediaRecorder?.isTypeSupported;
  if (env.MediaRecorder === undefined) return null;
  if (typeof probe !== "function") return "";
  for (const candidate of VIDEO_MIME_CANDIDATES) {
    try {
      if (probe(candidate)) return candidate;
    } catch {
      /* التالي */
    }
  }
  return "";
}

export function videoRecordingSupported(env: CameraGlobals = globalThis as CameraGlobals): boolean {
  return cameraSupported(env) && pickVideoMime(env) !== null;
}

export function classifyCameraError(error: unknown): CameraFailure {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return "denied";
  }
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "OverconstrainedError"
  ) {
    return "no_device";
  }
  if (name === "NotSupportedError" || name === "TypeError") return "unsupported";
  return "failed";
}

/** قيودُ البثّ: الكاميرا الخلفيّةُ افتراضاً (ما يُصوَّرُ في مشوارٍ غالباً)، و720p حدّاً أعلى. */
export function cameraConstraints(
  facing: CameraFacing,
  withAudio: boolean,
): MediaStreamConstraints {
  return {
    video: {
      facingMode: { ideal: facing },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
    audio: withAudio,
  };
}

export function stopStream(stream: MediaStream | null): void {
  if (stream === null) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* مُطفأٌ سلفاً */
    }
  }
}

export interface CapturedPhoto {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/**
 * يلتقطُ إطاراً من الفيديو الحيِّ إلى JPEG بالضلعِ الأقصى نفسِه الذي تُصغَّرُ إليه صورُ المعرض —
 * فلا وصفَ (EXIF/GPS) أصلاً، ولا فرقَ في الحجمِ بينَ صورةِ الكاميرا وصورةِ المعرض.
 * الكاميرا الأماميّةُ تُعكَسُ كما رآها المستخدمُ في المعاينة.
 */
export async function capturePhotoFrom(
  video: HTMLVideoElement,
  options: { readonly mirror: boolean; readonly maxBytes: number },
): Promise<CapturedPhoto | null> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (width === 0 || height === 0 || typeof document === "undefined") return null;
  const size = fitWithin(width, height, CHAT_IMAGE_MAX_SIDE);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (context === null) return null;
  if (options.mirror) {
    context.translate(size.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(video, 0, 0, size.width, size.height);
  const encode = (quality: number) =>
    new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
      } catch {
        resolve(null);
      }
    });
  let blob = await encode(CHAT_IMAGE_QUALITY);
  if (blob !== null && blob.size > options.maxBytes) blob = await encode(0.6);
  if (blob === null || blob.size > options.maxBytes) return null;
  return { blob, width: size.width, height: size.height };
}

export interface RecordedClip {
  readonly blob: Blob;
  readonly durationMs: number;
}

export interface ClipRecording {
  readonly startedAt: number;
  readonly stop: () => Promise<RecordedClip | null>;
  readonly cancel: () => void;
}

/**
 * يسجّلُ مقطعاً من بثٍّ مفتوح. يتوقّفُ ذاتيّاً عندَ أطولِ مدّةٍ أو عندَ اقترابِه من أكبرِ حجم
 * (`onAutoStop`)، فلا يُسجَّلُ مقطعٌ سيرفضُه الخادم. المدّةُ تُقاسُ بالساعةِ هنا لأنَّ WebM الحيَّ
 * بلا مدّةٍ في رأسِه، والخادمُ يقبلُ المدّةَ المُعلَنةَ ضمنَ حدودِه.
 */
export function startClipRecording(
  stream: MediaStream,
  options: {
    readonly maxMs: number;
    readonly maxBytes: number;
    readonly onAutoStop: () => void;
    readonly now?: () => number;
  },
): ClipRecording | null {
  const Recorder = (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
  const mime = pickVideoMime();
  if (Recorder === undefined || mime === null) return null;
  const now = options.now ?? (() => Date.now());
  let recorder: MediaRecorder;
  try {
    const settings: MediaRecorderOptions = {
      videoBitsPerSecond: CAMERA_VIDEO_BITS_PER_SECOND,
      audioBitsPerSecond: CAMERA_AUDIO_BITS_PER_SECOND,
    };
    recorder =
      mime === ""
        ? new Recorder(stream, settings)
        : new Recorder(stream, { ...settings, mimeType: mime });
  } catch {
    return null;
  }
  const chunks: Blob[] = [];
  let bytes = 0;
  let finished = false;
  const startedAt = now();
  let stoppedAt = startedAt;
  // هامشٌ 8%: الحاوية والقطعةُ الأخيرةُ تُضيفانِ ما لا يُرى قبلَ الإيقاف.
  const byteBudget = Math.floor(options.maxBytes * 0.92);
  const done = new Promise<RecordedClip | null>((resolve) => {
    recorder.onstop = () => {
      if (finished) return resolve(null);
      finished = true;
      const type = (recorder.mimeType || mime || "video/webm").toLowerCase();
      const blob = new Blob(chunks, { type });
      const durationMs = Math.max(0, stoppedAt - startedAt);
      resolve(blob.size > 0 ? { blob, durationMs } : null);
    };
  });
  const timer = setTimeout(() => {
    if (recorder.state === "recording") {
      stoppedAt = now();
      recorder.stop();
      options.onAutoStop();
    }
  }, options.maxMs);
  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data.size === 0) return;
    chunks.push(event.data);
    bytes += event.data.size;
    if (bytes >= byteBudget && recorder.state === "recording") {
      stoppedAt = now();
      recorder.stop();
      options.onAutoStop();
    }
  };
  try {
    recorder.start(1000);
  } catch {
    clearTimeout(timer);
    return null;
  }
  return {
    startedAt,
    stop: async () => {
      clearTimeout(timer);
      if (recorder.state === "recording") {
        stoppedAt = now();
        recorder.stop();
      }
      return done;
    },
    cancel: () => {
      clearTimeout(timer);
      finished = true;
      if (recorder.state === "recording") recorder.stop();
    },
  };
}
