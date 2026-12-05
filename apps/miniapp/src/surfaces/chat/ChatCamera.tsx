/**
 * الغرض: `WR-54` (ADR 0316) — شاشةُ الكاميرا داخلَ المحادثة: معاينةٌ حيّةٌ بملءِ الشاشة، والتقاطٌ
 *   أو تسجيلٌ بزرٍّ كبيرٍ واحد، وتبديلُ الأماميّةِ والخلفيّة. وما يُلتقَطُ يمرُّ بمعاينةِ الإرسالِ نفسِها
 *   التي تمرُّ بها صورُ المعرض — فلا إرسالَ بلا نظرةٍ أخيرة.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `OrderChat.tsx`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CameraFacing,
  type CameraFailure,
  type CapturedPhoto,
  type ClipRecording,
  cameraConstraints,
  capturePhotoFrom,
  classifyCameraError,
  type RecordedClip,
  startClipRecording,
  stopStream,
} from "./chat-camera.ts";
import { CloseIcon, SwitchCameraIcon } from "./chat-icons.tsx";
import { formatDuration } from "./chat-media-capture.ts";

export interface ChatCameraLabels {
  readonly title: string;
  readonly close: string;
  readonly switchCamera: string;
  readonly takePhoto: string;
  readonly startVideo: string;
  readonly stopVideo: string;
  readonly starting: string;
  readonly denied: string;
  readonly unsupported: string;
  readonly noDevice: string;
  readonly failed: string;
  /** زرُّ البديل: كاميرا الجهازِ عبرَ نافذةِ النظام. */
  readonly useSystemCamera: string;
}

export interface ChatCameraProps {
  readonly mode: "photo" | "video";
  readonly labels: ChatCameraLabels;
  readonly imageMaxBytes: number;
  readonly videoMaxBytes: number;
  readonly videoMaxMs: number;
  /** `WR-73` — موعدُ الإيقافِ الآليّ إن كان قبلَ الحدِّ المعروض (افتراضيًّا: الحدُّ نفسُه). */
  readonly recordMaxMs?: number;
  readonly onPhoto: (photo: CapturedPhoto) => void;
  readonly onVideo: (clip: RecordedClip) => void;
  readonly onClose: () => void;
  /** يُستدعى من داخلِ ضغطةِ المستخدم — فيقبلُ المتصفّحُ فتحَ نافذةِ النظام. */
  readonly onFallback: () => void;
  /** للاختبار: مصدرُ البثّ. */
  readonly openStream?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
}

type Phase =
  | { readonly kind: "starting" }
  | { readonly kind: "live" }
  | { readonly kind: "recording"; readonly startedAt: number }
  | { readonly kind: "busy" }
  | { readonly kind: "failed"; readonly reason: CameraFailure };

function defaultOpenStream(constraints: MediaStreamConstraints): Promise<MediaStream> {
  const media = (globalThis as { navigator?: Navigator }).navigator?.mediaDevices;
  if (media === undefined || typeof media.getUserMedia !== "function") {
    return Promise.reject(Object.assign(new Error("unsupported"), { name: "NotSupportedError" }));
  }
  return media.getUserMedia(constraints);
}

export function ChatCamera({
  mode,
  labels,
  imageMaxBytes,
  videoMaxBytes,
  videoMaxMs,
  recordMaxMs = videoMaxMs,
  onPhoto,
  onVideo,
  onClose,
  onFallback,
  openStream = defaultOpenStream,
}: ChatCameraProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordingRef = useRef<ClipRecording | null>(null);
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [phase, setPhase] = useState<Phase>({ kind: "starting" });
  const [, setTick] = useState(0);

  // البثُّ يُفتَحُ لكلِّ اتّجاهٍ ويُطفأُ عندَ التبديلِ والإغلاق — لا كاميرا تبقى مضاءةً خلفَ الشاشة.
  useEffect(() => {
    let cancelled = false;
    setPhase({ kind: "starting" });
    openStream(cameraConstraints(facing, mode === "video"))
      .then((stream) => {
        if (cancelled) {
          stopStream(stream);
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video !== null) {
          video.srcObject = stream;
          void video.play?.()?.catch(() => {});
        }
        setPhase({ kind: "live" });
      })
      .catch((error: unknown) => {
        if (!cancelled) setPhase({ kind: "failed", reason: classifyCameraError(error) });
      });
    return () => {
      cancelled = true;
      recordingRef.current?.cancel();
      recordingRef.current = null;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, [facing, mode, openStream]);

  useEffect(() => {
    if (phase.kind !== "recording") return;
    let timer: ReturnType<typeof setTimeout>;
    const beat = () => {
      setTick((n) => n + 1);
      timer = setTimeout(beat, 250);
    };
    timer = setTimeout(beat, 250);
    return () => clearTimeout(timer);
  }, [phase.kind]);

  const finishClip = useCallback(async () => {
    const recording = recordingRef.current;
    if (recording === null) return;
    recordingRef.current = null;
    setPhase({ kind: "busy" });
    const clip = await recording.stop();
    if (clip === null) {
      setPhase({ kind: "failed", reason: "failed" });
      return;
    }
    onVideo(clip);
  }, [onVideo]);

  const shoot = async () => {
    const video = videoRef.current;
    if (video === null || phase.kind !== "live") return;
    setPhase({ kind: "busy" });
    const photo = await capturePhotoFrom(video, {
      mirror: facing === "user",
      maxBytes: imageMaxBytes,
    });
    if (photo === null) {
      setPhase({ kind: "failed", reason: "failed" });
      return;
    }
    onPhoto(photo);
  };

  const toggleRecording = () => {
    if (phase.kind === "recording") {
      void finishClip();
      return;
    }
    const stream = streamRef.current;
    if (stream === null || phase.kind !== "live") return;
    const recording = startClipRecording(stream, {
      maxMs: recordMaxMs,
      maxBytes: videoMaxBytes,
      onAutoStop: () => void finishClip(),
    });
    if (recording === null) {
      setPhase({ kind: "failed", reason: "unsupported" });
      return;
    }
    recordingRef.current = recording;
    setPhase({ kind: "recording", startedAt: recording.startedAt });
  };

  const failureText =
    phase.kind !== "failed"
      ? null
      : phase.reason === "denied"
        ? labels.denied
        : phase.reason === "unsupported"
          ? labels.unsupported
          : phase.reason === "no_device"
            ? labels.noDevice
            : labels.failed;

  const elapsed = phase.kind === "recording" ? Math.max(0, Date.now() - phase.startedAt) : 0;
  const recording = phase.kind === "recording";
  const mirrored = facing === "user";

  return (
    <div className="ocam" role="dialog" aria-modal="true" aria-label={labels.title}>
      <video
        ref={videoRef}
        className={mirrored ? "ocam__view ocam__view--mirror" : "ocam__view"}
        autoPlay
        playsInline
        muted
      />
      <div className="ocam__top">
        <button
          type="button"
          className="ocam__icon"
          aria-label={labels.close}
          title={labels.close}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
        {recording ? (
          <span className="ocam__timer" aria-live="polite">
            <span className="ocam__rec-dot" aria-hidden="true" />
            {formatDuration(elapsed)} / {formatDuration(videoMaxMs)}
          </span>
        ) : (
          <span className="ocam__title">{labels.title}</span>
        )}
        <button
          type="button"
          className="ocam__icon"
          aria-label={labels.switchCamera}
          title={labels.switchCamera}
          disabled={recording || phase.kind === "busy"}
          onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
        >
          <SwitchCameraIcon />
        </button>
      </div>

      {phase.kind === "starting" ? (
        <p className="ocam__status" role="status">
          {labels.starting}
        </p>
      ) : null}

      {failureText !== null ? (
        <div className="ocam__failed" role="alert">
          <p>{failureText}</p>
          <button type="button" className="ocam__fallback" onClick={onFallback}>
            {labels.useSystemCamera}
          </button>
        </div>
      ) : null}

      <div className="ocam__bottom">
        {mode === "photo" ? (
          <button
            type="button"
            className="ocam__shutter"
            aria-label={labels.takePhoto}
            title={labels.takePhoto}
            disabled={phase.kind !== "live"}
            onClick={() => void shoot()}
          >
            <span className="ocam__shutter-core" />
          </button>
        ) : (
          <button
            type="button"
            className={`ocam__shutter ocam__shutter--video${recording ? " ocam__shutter--on" : ""}`}
            aria-label={recording ? labels.stopVideo : labels.startVideo}
            title={recording ? labels.stopVideo : labels.startVideo}
            aria-pressed={recording}
            disabled={phase.kind !== "live" && !recording}
            onClick={toggleRecording}
          >
            <span className="ocam__shutter-core" />
          </button>
        )}
      </div>
    </div>
  );
}
