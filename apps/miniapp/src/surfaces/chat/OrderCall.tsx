/**
 * الغرض: `WR-52` (ADR 0314) — مكالمةُ الصوتِ بينَ الراكبِ والسائقِ داخلَ التطبيق: زرُّ
 *   «اتصال»، وشاشةُ مكالمةٍ صادرةٍ وواردةٍ ونشطةٍ (كتمٌ وإنهاءٌ ومدّة)، وأسبابُ التعذّرِ بوضوح.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `OrderChat.tsx` (`useOrderCall`).
 *
 * الحقيقةُ في الخادم: البدءُ والردُّ والإنهاءُ نداءاتُ HTTP تحكمُها القاعدة، والقناةُ تنقلُ
 * «تغيّرت المكالمة» وإشاراتِ WebRTC فقط. والميكروفونُ لا يُطلَبُ إلّا بضغطةِ المستخدم.
 */

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  CallMicError,
  type CallPeer,
  type CallPeerPorts,
  callsSupported,
  createCallPeer,
} from "./call-peer.ts";
import { formatDuration } from "./chat-media-capture.ts";
import {
  type CallApi,
  type CallEndReason,
  type CallView,
  type ChatRole,
  callFailureOf,
} from "./order-chat-client.ts";

export interface CallLabels {
  readonly call: string;
  /** «{name}» يُستبدَلُ باسمِ الطرفِ الآخر. */
  readonly calling: string;
  readonly incoming: string;
  readonly answer: string;
  readonly decline: string;
  readonly hangup: string;
  readonly mute: string;
  readonly unmute: string;
  readonly connecting: string;
  readonly ended: string;
  readonly noAnswer: string;
  readonly busy: string;
  readonly failed: string;
  readonly micDenied: string;
  readonly unsupported: string;
  readonly relay: string;
  /** سطورُ السجلّ. */
  readonly lineCompleted: string;
  readonly lineMissedMine: string;
  readonly lineMissedTheirs: string;
  readonly lineDeclined: string;
  readonly lineFailed: string;
}

export type CallPhase =
  | { readonly phase: "idle" }
  | { readonly phase: "outgoing"; readonly call: CallView | null }
  | { readonly phase: "incoming"; readonly call: CallView }
  | { readonly phase: "connecting"; readonly call: CallView }
  | { readonly phase: "active"; readonly call: CallView; readonly since: number }
  | { readonly phase: "ended"; readonly message: string };

/** معرّفُ المكالمةِ في الطورِ إن كانت حيّة. */
function callIdOf(p: CallPhase): string | null {
  return p.phase === "idle" || p.phase === "ended" ? null : (p.call?.id ?? null);
}

/** ما تقدّمُه المحادثةُ للمكالمة: أحداثُ القناةِ وإرسالُ الإشارة. */
export interface CallBus {
  readonly subscribe: (listener: CallBusListener) => () => void;
  readonly sendSignal: (callId: string, data: Record<string, unknown>) => void;
}

export interface CallBusListener {
  readonly onState: (callId: string, state: string) => void;
  readonly onSignal: (callId: string, fromRole: string, data: Record<string, unknown>) => void;
}

const ENDED_NOTICE_MS = 2600;

export function useOrderCall(input: {
  readonly orderId: string;
  readonly enabled: boolean;
  readonly myRole: ChatRole | null;
  readonly counterpartName: string;
  readonly labels: CallLabels;
  readonly api: CallApi;
  readonly bus: CallBus;
  readonly ports?: CallPeerPorts;
  readonly supported?: () => boolean;
}): { readonly phase: CallPhase; readonly start: () => void; readonly overlay: ReactNode } {
  const { orderId, enabled, myRole, labels, api, bus } = input;
  const supported = input.supported ?? callsSupported;
  const [phase, setPhaseState] = useState<CallPhase>({ phase: "idle" });
  const phaseRef = useRef<CallPhase>(phase);
  const peerRef = useRef<CallPeer | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [muted, setMuted] = useState(false);
  const [, setTick] = useState(0);

  const setPhase = useCallback((next: CallPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const clearRing = useCallback(() => {
    if (ringTimer.current !== null) clearTimeout(ringTimer.current);
    ringTimer.current = null;
  }, []);

  const teardown = useCallback(() => {
    clearRing();
    peerRef.current?.close();
    peerRef.current = null;
    if (audioRef.current !== null) audioRef.current.srcObject = null;
    setMuted(false);
  }, [clearRing]);

  const finish = useCallback(
    (message: string | null) => {
      teardown();
      if (endedTimer.current !== null) clearTimeout(endedTimer.current);
      if (message === null) {
        setPhase({ phase: "idle" });
        return;
      }
      setPhase({ phase: "ended", message });
      endedTimer.current = setTimeout(() => {
        if (phaseRef.current.phase === "ended") setPhase({ phase: "idle" });
      }, ENDED_NOTICE_MS);
    },
    [setPhase, teardown],
  );

  const endOnServer = useCallback(
    (callId: string, reason: CallEndReason) => {
      void api.end(orderId, callId, reason).catch(() => undefined);
    },
    [api, orderId],
  );

  const makePeer = useCallback(
    (role: "caller" | "callee", callId: string) =>
      createCallPeer({
        role,
        send: (data) => bus.sendSignal(callId, data),
        onRemoteStream: (stream) => {
          const audio = audioRef.current;
          if (audio === null) return;
          audio.srcObject = stream;
          void audio.play().catch(() => undefined);
        },
        onState: (state) => {
          const current = phaseRef.current;
          if (callIdOf(current) !== callId) return;
          if (
            state === "connected" &&
            current.phase !== "active" &&
            current.phase !== "idle" &&
            current.phase !== "ended"
          ) {
            clearRing();
            setPhase({ phase: "active", call: current.call as CallView, since: Date.now() });
          } else if (state === "failed") {
            endOnServer(callId, "failed");
            finish(labels.failed);
          }
        },
        ...(input.ports === undefined ? {} : { ports: input.ports }),
      }),
    [bus, endOnServer, finish, input.ports, labels.failed, setPhase, clearRing],
  );

  const failureMessage = useCallback(
    (error: unknown): string => {
      if (error instanceof CallMicError)
        return error.reason === "denied" ? labels.micDenied : labels.failed;
      const kind = callFailureOf(error);
      if (kind === "busy") return labels.busy;
      if (kind === "relay") return labels.relay;
      if (kind === "disabled") return labels.unsupported;
      return labels.failed;
    },
    [labels],
  );

  const showIncoming = useCallback(
    (call: CallView) => {
      if (phaseRef.current.phase !== "idle" && phaseRef.current.phase !== "ended") return;
      setPhase({ phase: "incoming", call });
      // المتّصلُ قد يختفي (أُغلِقَ تطبيقُه) فلا يصلُ «انتهت»: بعدَ مهلةِ الرنينِ يُسألُ الخادم —
      // وسؤالُه يُغلِقُ الرنينَ المنقضيَ «فائتة» ويُشعِرُ — ثمَّ تُطوى الشاشة.
      clearRing();
      ringTimer.current = setTimeout(
        () => {
          const current = phaseRef.current;
          if (current.phase !== "incoming" || current.call.id !== call.id) return;
          void api
            .current(orderId)
            .catch(() => null)
            .then((live) => {
              const now = phaseRef.current;
              if (now.phase !== "incoming" || now.call.id !== call.id) return;
              if (live === null || live.id !== call.id || live.state !== "ringing") finish(null);
            });
        },
        call.ringSeconds * 1000 + 3000,
      );
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate([300, 150, 300]);
        } catch {
          // لا اهتزازَ في هذا الجهاز.
        }
      }
    },
    [
      api,
      finish,
      orderId,
      setPhase, // المتّصلُ قد يختفي (أُغلِقَ تطبيقُه) فلا يصلُ «انتهت»: بعدَ مهلةِ الرنينِ يُسألُ الخادم —
      // وسؤالُه يُغلِقُ الرنينَ المنقضيَ «فائتة» ويُشعِرُ — ثمَّ تُطوى الشاشة.
      clearRing,
    ],
  );

  const checkCurrent = useCallback(async () => {
    try {
      const call = await api.current(orderId);
      if (call !== null && call.state === "ringing" && !call.outgoing) showIncoming(call);
    } catch {
      // لا شيءَ يُعرَض.
    }
  }, [api, orderId, showIncoming]);

  // مكالمةٌ ترنُّ الآنَ (فُتِحَ التطبيقُ من تنبيهِ «يتّصلُ بك»).
  useEffect(() => {
    if (!enabled) return;
    void checkCurrent();
  }, [checkCurrent, enabled]);

  useEffect(
    () =>
      bus.subscribe({
        onState: (callId, state) => {
          const current = phaseRef.current;
          const mine = callIdOf(current);
          if (mine === null) {
            if (state === "ringing" && enabled) void checkCurrent();
            return;
          }
          if (callId !== mine) return;
          if (state === "active" && current.phase === "outgoing" && current.call !== null) {
            clearRing();
            setPhase({ phase: "connecting", call: current.call });
            void peerRef.current?.offer();
          } else if (state === "ended") {
            const wasRinging = current.phase === "outgoing";
            const wasIncoming = current.phase === "incoming";
            finish(wasIncoming ? null : wasRinging ? labels.noAnswer : labels.ended);
          }
        },
        onSignal: (callId, fromRole, data) => {
          if (fromRole === myRole) return;
          if (callIdOf(phaseRef.current) !== callId) return;
          peerRef.current?.receive(data);
        },
      }),
    [
      bus,
      checkCurrent,
      enabled,
      finish,
      labels.ended,
      labels.noAnswer,
      myRole,
      setPhase,
      clearRing,
    ],
  );

  // عدّادُ المدّةِ أثناءَ المكالمةِ وحدَها.
  useEffect(() => {
    if (phase.phase !== "active") return undefined;
    // عرضٌ محلّيٌّ لا نداءَ فيه للخادم — مؤقّتٌ يُعيدُ جدولةَ نفسِه كـ`use-seconds-left`.
    let handle: ReturnType<typeof setTimeout>;
    const tick = (): void => {
      setTick((n) => n + 1);
      handle = setTimeout(tick, 1000);
    };
    handle = setTimeout(tick, 1000);
    return () => clearTimeout(handle);
  }, [phase.phase]);

  // مغادرةُ الشاشةِ تُنهي المكالمةَ ولا تتركُ الميكروفونَ مفتوحاً.
  useEffect(
    () => () => {
      const callId = callIdOf(phaseRef.current);
      if (callId !== null) {
        const p = phaseRef.current.phase;
        endOnServer(callId, p === "incoming" ? "decline" : p === "outgoing" ? "cancel" : "hangup");
      }
      teardown();
      if (endedTimer.current !== null) clearTimeout(endedTimer.current);
    },
    [endOnServer, teardown],
  );

  const start = useCallback(() => {
    if (!enabled || phaseRef.current.phase !== "idle") return;
    if (!supported()) {
      finish(labels.unsupported);
      return;
    }
    setPhase({ phase: "outgoing", call: null });
    void (async () => {
      let session: Awaited<ReturnType<CallApi["start"]>>;
      try {
        session = await api.start(orderId);
      } catch (error) {
        finish(failureMessage(error));
        return;
      }
      if (session.status === "incoming") {
        // اتّصلا معاً: مكالمةُ الآخرِ ترنُّ عندي — تُعرَضُ للرد.
        setPhase({ phase: "idle" });
        showIncoming(session.call);
        return;
      }
      const callId = session.call.id;
      setPhase({ phase: "outgoing", call: session.call });
      const peer = makePeer("caller", callId);
      peerRef.current = peer;
      try {
        await peer.prepare(session.iceServers as RTCIceServer[]);
      } catch (error) {
        endOnServer(callId, "failed");
        finish(failureMessage(error));
        return;
      }
      if (session.call.ringSeconds > 0) {
        ringTimer.current = setTimeout(() => {
          if (phaseRef.current.phase === "outgoing") {
            endOnServer(callId, "timeout");
            finish(labels.noAnswer);
          }
        }, session.call.ringSeconds * 1000);
      }
    })();
  }, [
    api,
    enabled,
    endOnServer,
    finish,
    labels,
    makePeer,
    orderId,
    setPhase,
    showIncoming,
    supported,
    failureMessage,
  ]);

  const answer = () => {
    const current = phaseRef.current;
    if (current.phase !== "incoming") return;
    if (!supported()) {
      endOnServer(current.call.id, "failed");
      finish(labels.unsupported);
      return;
    }
    const callId = current.call.id;
    setPhase({ phase: "connecting", call: current.call });
    const peer = makePeer("callee", callId);
    peerRef.current = peer;
    void (async () => {
      try {
        const session = await api.answer(orderId, callId);
        await peer.prepare(session.iceServers as RTCIceServer[]);
      } catch (error) {
        endOnServer(callId, "failed");
        finish(failureMessage(error));
      }
    })();
  };

  const decline = () => {
    const current = phaseRef.current;
    if (current.phase !== "incoming") return;
    endOnServer(current.call.id, "decline");
    finish(null);
  };

  const hangup = () => {
    const current = phaseRef.current;
    const callId = callIdOf(current);
    if (callId === null) {
      finish(null);
      return;
    }
    endOnServer(callId, current.phase === "outgoing" ? "cancel" : "hangup");
    finish(labels.ended);
  };

  const toggleMute = () => {
    const next = !muted;
    peerRef.current?.setMuted(next);
    setMuted(next);
  };

  const name = input.counterpartName;
  const ringingIn = phase.phase === "incoming";
  const ringingOut = phase.phase === "outgoing";
  let overlay: ReactNode = null;
  if (phase.phase !== "idle") {
    const status =
      phase.phase === "outgoing"
        ? labels.calling.replace("{name}", name)
        : phase.phase === "incoming"
          ? labels.incoming.replace("{name}", name)
          : phase.phase === "connecting"
            ? labels.connecting
            : phase.phase === "active"
              ? formatDuration(Date.now() - phase.since)
              : phase.message;
    overlay = (
      <div
        className={
          ringingIn ? "ocall ocall--incoming" : ringingOut ? "ocall ocall--outgoing" : "ocall"
        }
        role="dialog"
        aria-modal="true"
        aria-label={labels.call}
      >
        <div className="ocall__card">
          <span className="ocall__avatar" aria-hidden="true">
            {name.slice(0, 1)}
          </span>
          <p className="ocall__name">{name}</p>
          <p className="ocall__status" role="status" aria-live="polite" dir="auto">
            {status}
          </p>
          <div className="ocall__actions">
            {phase.phase === "incoming" ? (
              <>
                <button type="button" className="ocall__btn ocall__btn--decline" onClick={decline}>
                  <span aria-hidden="true">✕</span>
                  <span>{labels.decline}</span>
                </button>
                <button type="button" className="ocall__btn ocall__btn--answer" onClick={answer}>
                  <span aria-hidden="true">📞</span>
                  <span>{labels.answer}</span>
                </button>
              </>
            ) : phase.phase === "ended" ? null : (
              <>
                {phase.phase === "active" || phase.phase === "connecting" ? (
                  <button
                    type="button"
                    className={
                      muted
                        ? "ocall__btn ocall__btn--mute ocall__btn--muted"
                        : "ocall__btn ocall__btn--mute"
                    }
                    aria-pressed={muted}
                    onClick={toggleMute}
                  >
                    <span aria-hidden="true">{muted ? "🔇" : "🎙"}</span>
                    <span>{muted ? labels.unmute : labels.mute}</span>
                  </button>
                ) : null}
                <button type="button" className="ocall__btn ocall__btn--decline" onClick={hangup}>
                  <span aria-hidden="true">✕</span>
                  <span>{labels.hangup}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return {
    phase,
    start,
    overlay: (
      <>
        {overlay}
        {/* biome-ignore lint/a11y/useMediaCaption: صوتُ مكالمةٍ حيّةٍ بين طرفَين. */}
        <audio ref={audioRef} className="ocht__file" autoPlay playsInline />
      </>
    ),
  };
}

/** سطرُ المكالمةِ في السجلِّ بنصِّه المترجَم. */
export function callLineText(
  labels: CallLabels,
  line: { readonly outcome: string; readonly duration: string | null },
  mine: boolean,
): string {
  if (line.outcome === "completed") return `${labels.lineCompleted} · ${line.duration ?? ""}`;
  if (line.outcome === "missed") return mine ? labels.lineMissedMine : labels.lineMissedTheirs;
  if (line.outcome === "declined") return labels.lineDeclined;
  return labels.lineFailed;
}
