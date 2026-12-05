/**
 * الغرض: `WR-34` (ADR 0305) — عرضُ وسائطِ المحادثةِ داخلَ الفقاعة: صورةٌ مصغَّرةٌ تُفتَحُ
 *   بحجمٍ مناسب، ومشغِّلُ رسالةٍ صوتيّةٍ بمدّتِها. الملفُّ يُقرأُ برابطٍ موقَّعٍ قصيرٍ يُطلَبُ
 *   عندَ الحاجةِ وحدَها (الصورةُ حينَ تقتربُ من الشاشة، والصوتُ حينَ يُضغَطُ «تشغيل»)،
 *   ويُجدَّدُ مرّةً إن انتهى.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `OrderChat.tsx`.
 */

import {
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PauseIcon, PlayIcon } from "./chat-icons.tsx";
import { formatDuration } from "./chat-media-capture.ts";
import type { ChatAttachment, ChatAttachmentLink } from "./order-chat-client.ts";

export interface ChatMediaLabels {
  readonly imageMessage: string;
  readonly voiceMessage: string;
  /** `WR-52` — مقطعُ الفيديو. */
  readonly videoMessage: string;
  readonly openImage: string;
  readonly closeImage: string;
  readonly play: string;
  readonly pause: string;
  readonly mediaLoading: string;
  readonly mediaLoadFailed: string;
  readonly mediaExpired: string;
  readonly voiceCannotPlay: string;
  readonly retry: string;
  /** `WR-53` — زرُّ سرعةِ التشغيل (غيابُه ⇒ لا زرّ). */
  readonly actions?: { readonly speed: string };
}

/** `WR-53` — سرعاتُ الرسالةِ الصوتيّة كتيليجرام وواتساب. */
export const VOICE_RATES = [1, 1.5, 2] as const;

/** موجةٌ ثابتةٌ لكلِّ ملفٍّ (من معرّفِه) — شكلٌ لا قياس: لا يُحلَّلُ الصوتُ في الجهاز. */
export function waveOf(seed: string, bars = 28): readonly number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const out: number[] = [];
  for (let i = 0; i < bars; i += 1) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    out.push(28 + (Math.abs(h) % 72));
  }
  return out;
}

export type FetchAttachmentLink = (attachmentId: string) => Promise<ChatAttachmentLink>;

/** الرابطُ صالحٌ إن بقيَ له أكثرُ من نصفِ دقيقة. */
const LINK_MARGIN_MS = 30_000;

/** ذاكرةُ روابطَ في الجلسةِ وحدَها (لا تخزينَ في الجهاز). */
export function createLinkCache(fetchLink: FetchAttachmentLink, now: () => number = Date.now) {
  const cache = new Map<string, ChatAttachmentLink>();
  return async (attachmentId: string, fresh = false): Promise<ChatAttachmentLink> => {
    const known = cache.get(attachmentId);
    if (!fresh && known !== undefined && Date.parse(known.expiresAt) - now() > LINK_MARGIN_MS) {
      return known;
    }
    const link = await fetchLink(attachmentId);
    cache.set(attachmentId, link);
    return link;
  };
}

type LinkState =
  | { readonly state: "idle" }
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly url: string }
  | { readonly state: "failed" };

function useVisible<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (node === null || visible) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);
  return [ref, visible];
}

export function ChatImage({
  attachment,
  localUrl,
  getLink,
  labels,
}: {
  readonly attachment: ChatAttachment | null;
  /** معاينةٌ محلّيّةٌ لمعلَّقٍ لم يؤكَّد بعد. */
  readonly localUrl?: string | null;
  readonly getLink: ((attachmentId: string, fresh?: boolean) => Promise<ChatAttachmentLink>) | null;
  readonly labels: ChatMediaLabels;
}) {
  const [box, visible] = useVisible<HTMLSpanElement>();
  const [link, setLink] = useState<LinkState>({ state: "idle" });
  const [viewing, setViewing] = useState(false);
  const retried = useRef(false);
  const id = attachment?.id ?? null;
  const available = attachment?.available === true;

  const load = useCallback(
    async (fresh: boolean) => {
      if (id === null || getLink === null) return;
      setLink({ state: "loading" });
      try {
        const next = await getLink(id, fresh);
        setLink({ state: "ready", url: next.url });
      } catch {
        setLink({ state: "failed" });
      }
    },
    [getLink, id],
  );

  useEffect(() => {
    if (localUrl || !visible || !available || link.state !== "idle") return;
    void load(false);
  }, [available, link.state, load, localUrl, visible]);

  const src = localUrl ?? (link.state === "ready" ? link.url : null);
  const ratio =
    attachment?.width && attachment.height
      ? `${String(attachment.width)} / ${String(attachment.height)}`
      : "4 / 3";

  if (!localUrl && attachment !== null && !available) {
    return <span className="ocht__media-note">{labels.mediaExpired}</span>;
  }

  return (
    <span ref={box} className="ocht__image" style={{ aspectRatio: ratio }}>
      {src !== null ? (
        <button
          type="button"
          className="ocht__image-open"
          aria-label={labels.openImage}
          onClick={() => setViewing(true)}
        >
          <img
            src={src}
            alt={labels.imageMessage}
            loading="lazy"
            decoding="async"
            onError={() => {
              // رابطٌ انتهى أثناءَ بقاءِ الشاشة: تجديدٌ واحدٌ لا حلقة.
              if (localUrl || retried.current) {
                setLink({ state: "failed" });
                return;
              }
              retried.current = true;
              void load(true);
            }}
          />
        </button>
      ) : link.state === "failed" ? (
        <span className="ocht__media-note" role="status">
          {labels.mediaLoadFailed}{" "}
          <button
            type="button"
            className="ocht__retry"
            onClick={() => {
              retried.current = false;
              void load(true);
            }}
          >
            {labels.retry}
          </button>
        </span>
      ) : (
        <span className="ocht__media-loading">{labels.mediaLoading}</span>
      )}
      {viewing && src !== null ? (
        <ImageViewer src={src} labels={labels} onClose={() => setViewing(false)} />
      ) : null}
    </span>
  );
}

function ImageViewer({
  src,
  labels,
  onClose,
}: {
  readonly src: string;
  readonly labels: ChatMediaLabels;
  readonly onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <span className="ocht__viewer" role="dialog" aria-modal="true" aria-label={labels.imageMessage}>
      <button ref={closeRef} type="button" className="ocht__viewer-close" onClick={onClose}>
        {labels.closeImage}
      </button>
      <img className="ocht__viewer-img" src={src} alt={labels.imageMessage} />
    </span>
  );
}

type PlayerState = "idle" | "loading" | "playing" | "paused" | "failed" | "unplayable";

export function ChatVoice({
  attachment,
  localUrl,
  durationMs,
  getLink,
  labels,
}: {
  readonly attachment: ChatAttachment | null;
  readonly localUrl?: string | null;
  readonly durationMs: number | null;
  readonly getLink: ((attachmentId: string, fresh?: boolean) => Promise<ChatAttachmentLink>) | null;
  readonly labels: ChatMediaLabels;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<PlayerState>("idle");
  const [position, setPosition] = useState(0);
  const [srcSet, setSrcSet] = useState(false);
  const retried = useRef(false);
  const [rate, setRate] = useState<(typeof VOICE_RATES)[number]>(1);
  const total = durationMs ?? attachment?.durationMs ?? null;
  const wave = useMemo(
    () => waveOf(attachment?.id ?? localUrl ?? "voice"),
    [attachment?.id, localUrl],
  );

  useEffect(() => {
    const audio = audioRef.current;
    const mime = attachment?.mimeType;
    if (audio === null || mime === undefined || typeof audio.canPlayType !== "function") return;
    // `audio/webm` على iOS قبلَ Safari 18.4 (أو `audio/ogg`) قد لا يُشغَّل — قولٌ صريحٌ لا صمت.
    const base = mime.split(";")[0] ?? mime;
    if (audio.canPlayType(base) === "" && audio.canPlayType(mime) === "") setState("unplayable");
  }, [attachment?.mimeType]);

  if (!localUrl && attachment !== null && !attachment.available) {
    return <span className="ocht__media-note">{labels.mediaExpired}</span>;
  }

  const start = async (fresh = false) => {
    const audio = audioRef.current;
    if (audio === null) return;
    if (!srcSet || fresh) {
      if (localUrl) {
        audio.src = localUrl;
      } else {
        if (attachment === null || getLink === null) return;
        setState("loading");
        try {
          const link = await getLink(attachment.id, fresh);
          audio.src = link.url;
        } catch {
          setState("failed");
          return;
        }
      }
      setSrcSet(true);
    }
    try {
      setState("loading");
      audio.playbackRate = rate;
      await audio.play();
      setState("playing");
    } catch {
      setState((current) => (current === "unplayable" ? current : "failed"));
    }
  };

  const toggle = () => {
    const audio = audioRef.current;
    if (audio === null) return;
    if (state === "playing") {
      audio.pause();
      setState("paused");
      return;
    }
    retried.current = false;
    void start();
  };

  const progress =
    total !== null && total > 0 ? Math.min(100, Math.round((position / total) * 100)) : 0;

  const cycleRate = () => {
    const next = VOICE_RATES[(VOICE_RATES.indexOf(rate) + 1) % VOICE_RATES.length] ?? 1;
    setRate(next);
    if (audioRef.current !== null) audioRef.current.playbackRate = next;
  };

  /** نقرُ الموجةِ ينقلُ الموضع — بعدَ أوّلِ تشغيلٍ (حينَ عُرفَ الملف). */
  const seek = (event: MouseEvent<HTMLButtonElement>) => {
    const audio = audioRef.current;
    if (audio === null || !srcSet || total === null || total <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const x = rtl ? box.right - event.clientX : event.clientX - box.left;
    const ratio = Math.min(1, Math.max(0, x / box.width));
    audio.currentTime = (ratio * total) / 1000;
    setPosition(ratio * total);
  };

  return (
    <span className="ocht__voice">
      {state === "unplayable" ? (
        <span className="ocht__media-note">{labels.voiceCannotPlay}</span>
      ) : (
        <button
          type="button"
          className="ocht__voice-play"
          aria-label={state === "playing" ? labels.pause : labels.play}
          disabled={state === "loading"}
          onClick={toggle}
        >
          {state === "playing" ? <PauseIcon /> : <PlayIcon />}
        </button>
      )}
      <button
        type="button"
        className="ocht__voice-track"
        tabIndex={-1}
        aria-hidden="true"
        onClick={seek}
      >
        {wave.map((height, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: موجةٌ ثابتةُ الطولِ والترتيب.
            key={index}
            className={`ocht__wave-bar${(index + 0.5) / wave.length <= progress / 100 ? " ocht__wave-bar--on" : ""}`}
            style={{ blockSize: `${String(height)}%` }}
          />
        ))}
        <span className="ocht__voice-fill" style={{ inlineSize: `${String(progress)}%` }} />
      </button>
      {labels.actions !== undefined && (state === "playing" || state === "paused") ? (
        <button
          type="button"
          className="ocht__voice-rate"
          aria-label={labels.actions.speed}
          title={labels.actions.speed}
          onClick={cycleRate}
        >
          {`${String(rate)}×`}
        </button>
      ) : null}
      <span className="ocht__voice-time" dir="ltr">
        {state === "playing" || state === "paused"
          ? `${formatDuration(position)} / ${formatDuration(total)}`
          : formatDuration(total)}
      </span>
      <span className="ocht__sr">{labels.voiceMessage}</span>
      {state === "loading" ? (
        <span className="ocht__media-loading">{labels.mediaLoading}</span>
      ) : null}
      {state === "failed" ? (
        <span className="ocht__media-note" role="status">
          {labels.mediaLoadFailed}{" "}
          <button type="button" className="ocht__retry" onClick={() => void start(true)}>
            {labels.retry}
          </button>
        </span>
      ) : null}
      {/* biome-ignore lint/a11y/useMediaCaption: رسالةٌ صوتيّةٌ بين طرفَين — لا نصَّ مرافقًا لها. */}
      <audio
        ref={audioRef}
        preload="none"
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime * 1000)}
        onEnded={() => {
          setState("paused");
          setPosition(0);
        }}
        onError={() => {
          if (!srcSet) return;
          // رابطٌ انتهى: تجديدٌ واحدٌ ثمَّ «تعذّر».
          if (!localUrl && !retried.current) {
            retried.current = true;
            void start(true);
            return;
          }
          setState("failed");
        }}
      />
    </span>
  );
}

/**
 * `WR-52` (ADR 0314) — مقطعُ فيديو في الفقاعة: لا يُحمَّلُ شيءٌ قبلَ أن يضغطَ القارئُ «تشغيل»
 * (الرابطُ الموقَّعُ يُطلَبُ عندَها)، ثمَّ مشغِّلُ المتصفّحِ نفسُه بأدواتِه، داخلَ الصفحةِ
 * (`playsInline`) لا ملءَ الشاشةِ قسراً على iOS. ولا تشغيلَ تلقائيَّ قبلَ الضغطة.
 */
export function ChatVideo({
  attachment,
  localUrl,
  durationMs,
  getLink,
  labels,
}: {
  readonly attachment: ChatAttachment | null;
  readonly localUrl?: string | null;
  readonly durationMs: number | null;
  readonly getLink: ((attachmentId: string, fresh?: boolean) => Promise<ChatAttachmentLink>) | null;
  readonly labels: ChatMediaLabels;
}) {
  const [link, setLink] = useState<LinkState>({ state: "idle" });
  const retried = useRef(false);
  const playOnLoad = useRef(false);
  const total = durationMs ?? attachment?.durationMs ?? null;
  const ratio =
    attachment?.width && attachment.height
      ? `${String(attachment.width)} / ${String(attachment.height)}`
      : "16 / 9";

  const load = useCallback(
    async (fresh: boolean) => {
      if (attachment === null || getLink === null) return;
      setLink({ state: "loading" });
      try {
        const next = await getLink(attachment.id, fresh);
        setLink({ state: "ready", url: next.url });
      } catch {
        setLink({ state: "failed" });
      }
    },
    [attachment, getLink],
  );

  if (!localUrl && attachment !== null && !attachment.available) {
    return <span className="ocht__media-note">{labels.mediaExpired}</span>;
  }

  const src = localUrl ?? (link.state === "ready" ? link.url : null);

  return (
    <span className="ocht__video" style={{ aspectRatio: ratio }}>
      {src !== null ? (
        // biome-ignore lint/a11y/useMediaCaption: مقطعٌ بين طرفَي مشوارٍ — لا نصَّ مرافقًا له.
        <video
          className="ocht__video-el"
          src={src}
          controls
          playsInline
          preload="metadata"
          onLoadedData={(event) => {
            // التشغيلُ بعدَ ضغطةِ القارئِ وحدَها — لا تشغيلَ تلقائيَّ عندَ العرض.
            if (!playOnLoad.current) return;
            playOnLoad.current = false;
            event.currentTarget.play().catch(() => undefined);
          }}
          aria-label={labels.videoMessage}
          onError={() => {
            if (localUrl || retried.current) {
              setLink({ state: "failed" });
              return;
            }
            retried.current = true;
            void load(true);
          }}
        />
      ) : link.state === "failed" ? (
        <span className="ocht__media-note" role="status">
          {labels.mediaLoadFailed}{" "}
          <button
            type="button"
            className="ocht__retry"
            onClick={() => {
              retried.current = false;
              void load(true);
            }}
          >
            {labels.retry}
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="ocht__video-play"
          aria-label={`${labels.play} — ${labels.videoMessage}`}
          disabled={link.state === "loading"}
          onClick={() => {
            playOnLoad.current = true;
            void load(false);
          }}
        >
          <span className="ocht__video-icon" aria-hidden="true">
            {link.state === "loading" ? "…" : "▶"}
          </span>
          <span className="ocht__video-time" dir="ltr">
            {link.state === "loading" ? labels.mediaLoading : formatDuration(total)}
          </span>
        </button>
      )}
    </span>
  );
}

/** `WR-52` — قراءةُ مدّةِ المقطعِ وأبعادِه من الجهازِ قبلَ الرفع (لا رفعَ لمقطعٍ يرفضُه الخادم). */
export function probeVideo(
  blob: Blob,
  timeoutMs = 8000,
): Promise<{
  readonly durationMs: number;
  readonly width: number | null;
  readonly height: number | null;
} | null> {
  if (
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(blob);
    let settled = false;
    const finish = (
      value: { durationMs: number; width: number | null; height: number | null } | null,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => {
      const seconds = video.duration;
      if (!Number.isFinite(seconds) || seconds <= 0) {
        finish(null);
        return;
      }
      finish({
        durationMs: Math.round(seconds * 1000),
        width: video.videoWidth > 0 ? video.videoWidth : null,
        height: video.videoHeight > 0 ? video.videoHeight : null,
      });
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}
