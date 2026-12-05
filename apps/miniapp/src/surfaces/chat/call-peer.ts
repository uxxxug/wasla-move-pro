/**
 * الغرض: `WR-52` (ADR 0314) — طرفُ مكالمةِ الصوتِ في المتصفّح (WebRTC).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 * يُستخدم من: `OrderCall.tsx`.
 *
 * - الصوتُ وحدَه (`audio: true`)، والميكروفونُ لا يُطلَبُ إلّا بضغطةِ «اتصال» أو «رد».
 * - مُرحِّلٌ وحدَه (`iceTransportPolicy: "relay"`): لا يرى أحدُ الطرفَين عنوانَ الآخر.
 * - المتّصلُ يُنشئُ العرضَ (`offer`) بعدَ أن يردَّ الآخر؛ والمُجيبُ يُجيبُ (`answer`).
 *   والإشاراتُ الواصلةُ قبلَ الجاهزيّةِ تُحفَظُ بترتيبِها ثمَّ تُطبَّق.
 */

export type CallPeerRole = "caller" | "callee";
export type CallPeerState = "idle" | "connecting" | "connected" | "failed" | "closed";

export interface CallPeerPorts {
  readonly createConnection: (config: RTCConfiguration) => RTCPeerConnection;
  readonly getMicrophone: () => Promise<MediaStream>;
}

export const BROWSER_CALL_PORTS: CallPeerPorts = {
  createConnection: (config) => new RTCPeerConnection(config),
  getMicrophone: () =>
    navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    }),
};

export function callsSupported(): boolean {
  return (
    typeof RTCPeerConnection !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

export type MicFailure = "denied" | "no_device" | "failed";

export class CallMicError extends Error {
  constructor(readonly reason: MicFailure) {
    super(reason);
    this.name = "CallMicError";
  }
}

function micFailureOf(error: unknown): MicFailure {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no_device";
  return "failed";
}

export interface CallPeer {
  /** يطلبُ الميكروفونَ ويُنشئُ الاتّصال. يرمي `CallMicError`. */
  readonly prepare: (iceServers: readonly RTCIceServer[]) => Promise<void>;
  /** المتّصلُ وحدَه: بعدَ ردِّ الآخرِ يبدأُ التفاوض. */
  readonly offer: () => Promise<void>;
  /** إشارةٌ من الطرفِ الآخر. */
  readonly receive: (data: Record<string, unknown>) => void;
  readonly setMuted: (muted: boolean) => void;
  readonly close: () => void;
}

export function createCallPeer(input: {
  readonly role: CallPeerRole;
  readonly send: (data: Record<string, unknown>) => void;
  readonly onRemoteStream: (stream: MediaStream) => void;
  readonly onState: (state: CallPeerState) => void;
  readonly ports?: CallPeerPorts;
}): CallPeer {
  const ports = input.ports ?? BROWSER_CALL_PORTS;
  let pc: RTCPeerConnection | null = null;
  let mic: MediaStream | null = null;
  let closed = false;
  let remoteSet = false;
  let offered = false;
  // الردُّ قد يصلُ قبلَ أن يجهزَ الميكروفون: العرضُ يُؤجَّلُ إلى نهايةِ `prepare`.
  let offerWanted = false;
  const early: Record<string, unknown>[] = [];
  const pendingCandidates: RTCIceCandidateInit[] = [];

  const setState = (state: CallPeerState) => {
    if (!closed || state === "closed") input.onState(state);
  };

  async function flushCandidates(): Promise<void> {
    if (pc === null) return;
    while (pendingCandidates.length > 0) {
      const candidate = pendingCandidates.shift();
      if (candidate === undefined) break;
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // مرشَّحٌ لا يُقبَلُ لا يُسقِطُ المكالمة؛ غيرُه يكفي.
      }
    }
  }

  async function handle(data: Record<string, unknown>): Promise<void> {
    if (pc === null || closed) return;
    const type = data.type;
    try {
      if (type === "offer" && input.role === "callee" && typeof data.sdp === "string") {
        await pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        remoteSet = true;
        await flushCandidates();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        input.send({ type: "answer", sdp: answer.sdp ?? "" });
      } else if (type === "answer" && input.role === "caller" && typeof data.sdp === "string") {
        if (pc.signalingState !== "have-local-offer") return;
        await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        remoteSet = true;
        await flushCandidates();
      } else if (
        type === "candidate" &&
        typeof data.candidate === "object" &&
        data.candidate !== null
      ) {
        const candidate = data.candidate as RTCIceCandidateInit;
        if (remoteSet) {
          try {
            await pc.addIceCandidate(candidate);
          } catch {
            // كما فوق.
          }
        } else pendingCandidates.push(candidate);
      }
    } catch {
      setState("failed");
    }
  }

  async function sendOffer(): Promise<void> {
    if (pc === null || closed || offered || input.role !== "caller") return;
    offered = true;
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      await pc.setLocalDescription(offer);
      input.send({ type: "offer", sdp: offer.sdp ?? "" });
    } catch {
      setState("failed");
    }
  }

  return {
    prepare: async (iceServers) => {
      try {
        mic = await ports.getMicrophone();
      } catch (error) {
        throw new CallMicError(micFailureOf(error));
      }
      if (closed) {
        for (const track of mic.getTracks()) track.stop();
        return;
      }
      setState("connecting");
      pc = ports.createConnection({
        iceServers: iceServers as RTCIceServer[],
        iceTransportPolicy: "relay",
        bundlePolicy: "max-bundle",
      });
      for (const track of mic.getAudioTracks()) pc.addTrack(track, mic);
      pc.onicecandidate = (event) => {
        if (event.candidate !== null)
          input.send({ type: "candidate", candidate: event.candidate.toJSON() });
      };
      pc.ontrack = (event) => {
        const [stream] = event.streams;
        input.onRemoteStream(stream ?? new MediaStream([event.track]));
      };
      pc.onconnectionstatechange = () => {
        const state = pc?.connectionState;
        if (state === "connected") setState("connected");
        else if (state === "failed") setState("failed");
      };
      const queued = early.splice(0);
      for (const data of queued) await handle(data);
      if (offerWanted) await sendOffer();
    },
    offer: async () => {
      if (input.role !== "caller" || closed) return;
      if (pc === null) {
        offerWanted = true;
        return;
      }
      await sendOffer();
    },
    receive: (data) => {
      if (closed) return;
      if (pc === null) {
        early.push(data);
        return;
      }
      void handle(data);
    },
    setMuted: (muted) => {
      for (const track of mic?.getAudioTracks() ?? []) track.enabled = !muted;
    },
    close: () => {
      if (closed) return;
      closed = true;
      for (const track of mic?.getTracks() ?? []) track.stop();
      mic = null;
      try {
        pc?.close();
      } catch {
        // مغلقٌ أصلاً.
      }
      pc = null;
      input.onState("closed");
    },
  };
}
