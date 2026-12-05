/**
 * الغرض: `WR-52` (ADR 0314) — غرفةُ المحادثةِ في Mini App: الانتباهُ يحكمُ «مقروء»
 *   (فلا يُلغى إشعارُ تيليجرام لطرفٍ في الخلفيّة)، والفيديو، وسطورُ المكالمة، والفقاعات،
 *   ونظيرُ WebRTC بمنافذَ مزيّفة (ترحيلٌ وحده، وإشاراتٌ مبكّرةٌ مصفوفة، وميكروفونٌ يُغلَق).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/miniapp/src/surfaces/chat
 *
 * ما لا يُقاسُ هنا: لا DOM في `bun test` — تأثيراتُ الخطّافاتِ بعدَ التركيبِ والصوتُ الحقيقيّ
 * بين هاتفَين. القرارُ نفسُه دالّةٌ نقيّةٌ مُختبَرة، والتأثيرُ مقيّدٌ بها بفحصِ المصدر.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json";
import { fixedAttention } from "./attention.ts";
import { CallMicError, type CallPeerPorts, createCallPeer } from "./call-peer.ts";
import { type CallLabels, callLineText } from "./OrderCall.tsx";
import {
  CHAT_VIDEO_TYPES,
  continuesGroup,
  dayLabelOf,
  MessageRow,
  type OrderChatLabels,
  shouldMarkRead,
} from "./OrderChat.tsx";
import { type ChatMessage, callLineOf } from "./order-chat-client.ts";

const HERE = new URL(".", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, HERE), "utf8");

const CALL_KEYS = [
  "call",
  "calling",
  "incoming",
  "answer",
  "decline",
  "hangup",
  "mute",
  "unmute",
  "connecting",
  "ended",
  "noAnswer",
  "busy",
  "failed",
  "micDenied",
  "unsupported",
  "relay",
  "lineCompleted",
  "lineMissedMine",
  "lineMissedTheirs",
  "lineDeclined",
  "lineFailed",
] as const;

const callLabels = Object.fromEntries(CALL_KEYS.map((k) => [k, `«${k}»`])) as unknown as CallLabels;
const labels = new Proxy({} as Record<string, unknown>, {
  get: (_t, key) => (key === "call" ? callLabels : `«${String(key)}»`),
}) as unknown as OrderChatLabels;

function message(over: Partial<ChatMessage>): ChatMessage {
  return {
    id: "m1",
    seq: 1,
    senderRole: "driver",
    mine: false,
    clientMessageId: null,
    body: "نص",
    createdAt: "2026-11-19T10:00:00Z",
    kind: "text",
    location: null,
    translation: null,
    ...over,
  };
}

function row(m: ChatMessage, seen = false) {
  return renderToStaticMarkup(
    <ul>
      <MessageRow
        message={m}
        seen={seen}
        showingOriginal={false}
        localUrl={null}
        labels={labels}
        getLink={async () => ({
          url: "/x",
          expiresAt: "2099-01-01T00:00:00Z",
          mimeType: "video/mp4",
        })}
        onToggleOriginal={() => {}}
        renderLocation={() => null}
      />
    </ul>,
  );
}

describe("WR-52 — «مقروء» لمن هو أمامَ الشاشةِ وحدَه (سببُ غيابِ الإشعارات)", () => {
  it("لوحةٌ مفتوحةٌ والتطبيقُ في الخلفيّة لا تُعلِّمُ شيئاً مقروءاً", () => {
    expect(shouldMarkRead({ open: true, attended: false, lastSeq: 9, myRead: 3 })).toBe(false);
  });

  it("مفتوحةٌ ومنتبهٌ وثمّةَ جديد ⇒ تُعلَّم؛ لا جديد أو مطويّة ⇒ لا", () => {
    expect(shouldMarkRead({ open: true, attended: true, lastSeq: 9, myRead: 3 })).toBe(true);
    expect(shouldMarkRead({ open: true, attended: true, lastSeq: 9, myRead: 9 })).toBe(false);
    expect(shouldMarkRead({ open: false, attended: true, lastSeq: 9, myRead: 3 })).toBe(false);
    expect(shouldMarkRead({ open: true, attended: true, lastSeq: 0, myRead: 0 })).toBe(false);
  });

  it("تأثيرُ القراءةِ في الغرفةِ مقيّدٌ بالدالّةِ وبالانتباه", () => {
    const code = read("./OrderChat.tsx");
    expect(code).toContain("const attended = useAttention(attention);");
    expect(code).toContain("if (!shouldMarkRead({ open, attended, lastSeq, myRead })) return;");
    expect(code).toContain("}, [api, attended, lastSeq, myRead, open, orderId]);");
  });

  it("مصدرُ انتباهٍ ثابتٌ للاختبار يقرأُ قيمتَه", () => {
    expect(fixedAttention(false).read()).toBe(false);
    expect(fixedAttention(true).read()).toBe(true);
  });

  it("المصدرُ الحقيقيُّ يسمعُ تيليجرام (activated/deactivated) والظهور", () => {
    const code = read("./attention.ts");
    expect(code).toContain('onTelegramEvent("deactivated"');
    expect(code).toContain('onTelegramEvent("activated"');
    expect(code).toContain('"visibilitychange"');
  });
});

describe("WR-52 — الفقاعات", () => {
  it("✓ للمرسَلة و✓✓ للمقروءة، والكلمةُ لقارئِ الشاشة", () => {
    const sent = row(message({ mine: true, senderRole: "rider" }));
    // `WR-53`: العلامتانِ رسمٌ متّجهٌ — خطٌّ واحدٌ للواصلة، وخطّانِ للمقروءة.
    expect(sent.match(/<path /g)?.length).toBe(1);
    expect(sent).toContain("«delivered»");
    const seen = row(message({ mine: true, senderRole: "rider" }), true);
    expect(seen).toContain("ocht__tick--seen");
    expect(seen.match(/<path /g)?.length).toBe(2);
    expect(seen).toContain("«seen»");
  });

  it("الكتلة: المرسِلُ نفسُه في غضونِ ثلاثِ دقائقَ واليومِ نفسِه", () => {
    const a = message({ createdAt: "2026-11-19T10:00:00Z" });
    expect(continuesGroup(a, message({ createdAt: "2026-11-19T10:02:00Z" }))).toBe(true);
    expect(continuesGroup(a, message({ createdAt: "2026-11-19T10:04:00Z" }))).toBe(false);
    expect(continuesGroup(a, message({ mine: true, createdAt: "2026-11-19T10:01:00Z" }))).toBe(
      false,
    );
    expect(continuesGroup(undefined, a)).toBe(false);
    expect(continuesGroup(a, message({ kind: "call", createdAt: "2026-11-19T10:01:00Z" }))).toBe(
      false,
    );
  });

  it("فاصلُ اليوم: اليوم/أمس/تاريخ", () => {
    const now = new Date("2026-11-19T12:00:00");
    expect(dayLabelOf("2026-11-19T09:00:00", labels, now)).toBe("«today»");
    expect(dayLabelOf("2026-11-18T09:00:00", labels, now)).toBe("«yesterday»");
    expect(dayLabelOf("2026-11-10T09:00:00", labels, now)).toBe("10/11/2026");
  });
});

describe("WR-52 — الفيديو في المحادثة", () => {
  const video = message({
    kind: "video",
    body: "🎬",
    attachment: {
      id: "a1",
      kind: "video",
      mimeType: "video/mp4",
      byteSize: 1000,
      width: 720,
      height: 1280,
      durationMs: 12_000,
      available: true,
    },
  });

  it("الفقاعةُ زرُّ تشغيلٍ بمدّتِه ونسبتِه — لا يُطلَبُ الملفُّ قبلَ الضغطة", () => {
    const html = row(video);
    expect(html).toContain("ocht__video");
    expect(html).toContain("aspect-ratio:720 / 1280");
    expect(html).toContain("0:12");
    expect(html).toContain("«play» — «videoMessage»");
    expect(html).not.toContain("<video");
  });

  it("المنتهي يقولُ «انتهت»", () => {
    const expired = message({
      ...video,
      attachment: {
        ...(video.attachment as NonNullable<typeof video.attachment>),
        available: false,
      },
    });
    expect(row(expired)).toContain("«mediaExpired»");
  });

  it("المنتقي يقبلُ ما يقبلُه الخادمُ وحدَه، وخلفَ قدرةِ الخادم", () => {
    expect([...CHAT_VIDEO_TYPES]).toEqual(["video/mp4", "video/webm", "video/quicktime"]);
    const code = read("./OrderChat.tsx");
    expect(code).toMatch(
      /const videoOn =\s*mediaOn && \(snapshot\?\.media\.videoMaxBytes \?\? 0\) > 0/,
    );
    expect(code).toMatch(/\{videoOn \? \(\s*<input/);
    expect(code).toContain('accept={CHAT_VIDEO_TYPES.join(",")}');
    // الحجمُ والمدّةُ يُفحَصانِ قبلَ الرفع.
    expect(code).toContain("file.size > maxBytes");
    expect(code).toContain("probed.durationMs > maxMs");
  });

  it("لا تشغيلَ تلقائيّ — التشغيلُ بعدَ الضغطةِ وحدَها", () => {
    const code = read("./ChatMedia.tsx");
    expect(code).not.toMatch(/\bautoPlay\b/);
    expect(code).toContain("playOnLoad.current = true;");
  });
});

describe("WR-52 — سطورُ المكالمةِ في السجلّ", () => {
  it("تُقرأُ من نصِّ الخادم", () => {
    expect(callLineOf("📞 1:05")).toEqual({ outcome: "completed", duration: "1:05" });
    expect(callLineOf("📞 ✕")).toEqual({ outcome: "missed", duration: null });
    expect(callLineOf("📞 ⊘")).toEqual({ outcome: "declined", duration: null });
    expect(callLineOf("📞 !").outcome).toBe("failed");
  });

  it("الفائتةُ تختلفُ بين المتّصلِ والمتلقّي", () => {
    const missed = callLineOf("📞 ✕");
    expect(callLineText(callLabels, missed, true)).toBe("«lineMissedMine»");
    expect(callLineText(callLabels, missed, false)).toBe("«lineMissedTheirs»");
    expect(callLineText(callLabels, callLineOf("📞 2:10"), true)).toBe("«lineCompleted» · 2:10");
  });

  it("السطرُ في القائمةِ شارةٌ في الوسطِ لا فقاعة", () => {
    const html = row(message({ kind: "call", body: "📞 ✕" }));
    expect(html).toContain("ocht__call-line ocht__call-line--missed");
    expect(html).toContain("«lineMissedTheirs»");
    expect(html).not.toContain("ocht__msg");
  });

  it("كلُّ مفتاحٍ جديدٍ موجودٌ باللغاتِ الثلاث للراكبِ والسائق", () => {
    const keys = [
      ...CALL_KEYS.map((k) => `call.${k}`),
      ...[
        "videoMessage",
        "attachVideo",
        "videoPreview",
        "sendVideo",
        "preparingVideo",
        "videoTooLong",
      ].map((k) => `media.${k}`),
      "back",
      "today",
      "yesterday",
      "delivered",
    ];
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      for (const prefix of ["rider.active.chat", "driver.job.chat"]) {
        for (const key of keys) {
          expect(typeof dict[`${prefix}.${key}`]).toBe("string");
          expect(dict[`${prefix}.${key}`]?.length ?? 0).toBeGreaterThan(0);
        }
      }
    }
    expect(ar["rider.active.chat.media.videoTooLong"]).toContain("{max}");
  });

  it("الشاشتانِ تمرّرانِ تسمياتِ المكالمة", () => {
    for (const [file, prefix] of [
      ["../rider/active/rider-chat-labels.ts", "rider.active.chat"],
      ["../driver/job/driver-chat-labels.ts", "driver.job.chat"],
    ] as const) {
      const code = read(file);
      for (const key of CALL_KEYS) expect(code).toContain(`${key}: t("${prefix}.call.${key}")`);
    }
  });
});

describe("WR-52 — الغرفةُ بملءِ الشاشة", () => {
  it("زرُّ رجوعِ تيليجرام يُغلِقُ الغرفةَ أوّلاً، والغرفةُ وطبقةُ المكالمةِ في body", () => {
    const code = read("./OrderChat.tsx");
    expect(code).toContain("useBackOverride(open, close);");
    expect(code).toContain('role="dialog"');
    expect(code).toContain("createPortal(sheet, portalTarget)");
    expect(code).toContain("createPortal(call.overlay, portalTarget)");
  });

  it("زرُّ المكالمةِ خلفَ قدرةِ الخادمِ والطلبِ القابلِ للكتابة", () => {
    const code = read("./OrderChat.tsx");
    expect(code).toMatch(
      /const callsOn =\s*labels\.call !== undefined && snapshot\?\.callsEnabled === true && snapshot\.writable === true;/,
    );
  });
});

// ─── نظيرُ WebRTC بمنافذَ مزيّفة ───────────────────────────────────────────

class FakeTrack {
  enabled = true;
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

class FakeStream {
  readonly tracks = [new FakeTrack()];
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks;
  }
}

class FakePc {
  static last: FakePc[] = [];
  readonly config: RTCConfiguration;
  signalingState = "stable";
  connectionState = "new";
  local: RTCSessionDescriptionInit | null = null;
  remote: RTCSessionDescriptionInit | null = null;
  readonly candidates: RTCIceCandidateInit[] = [];
  readonly tracks: unknown[] = [];
  closed = false;
  onicecandidate:
    | ((e: { candidate: { toJSON: () => RTCIceCandidateInit } | null }) => void)
    | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  constructor(config: RTCConfiguration) {
    this.config = config;
    FakePc.last.push(this);
  }
  addTrack(track: unknown) {
    this.tracks.push(track);
  }
  async createOffer() {
    return { type: "offer" as const, sdp: "OFFER" };
  }
  async createAnswer() {
    return { type: "answer" as const, sdp: "ANSWER" };
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    this.local = d;
    this.signalingState = d.type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remote = d;
    this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
  }
  async addIceCandidate(c: RTCIceCandidateInit) {
    if (this.remote === null) throw new Error("no remote");
    this.candidates.push(c);
  }
  close() {
    this.closed = true;
  }
  connect() {
    this.connectionState = "connected";
    this.onconnectionstatechange?.();
  }
}

function fakePorts(
  mic: () => Promise<MediaStream> = async () => new FakeStream() as unknown as MediaStream,
) {
  const streams: FakeStream[] = [];
  const ports: CallPeerPorts = {
    createConnection: (config) => new FakePc(config) as unknown as RTCPeerConnection,
    getMicrophone: async () => {
      const s = (await mic()) as unknown as FakeStream;
      streams.push(s);
      return s as unknown as MediaStream;
    },
  };
  return { ports, streams };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("WR-52 — نظيرُ المكالمة", () => {
  it("مكالمةٌ كاملة: ترحيلٌ وحده، عرضٌ وردّ، ومرشَّحٌ مبكّرٌ يُصَفّ ثمّ يُضاف، والإغلاقُ يُطفئُ الميكروفون", async () => {
    FakePc.last = [];
    const callerPorts = fakePorts();
    const calleePorts = fakePorts();
    const states: string[] = [];
    // eslint-disable-next-line prefer-const
    let callee: ReturnType<typeof createCallPeer>;
    const caller = createCallPeer({
      role: "caller",
      send: (data) => callee.receive(data),
      onRemoteStream: () => {},
      onState: (s) => states.push(`caller:${s}`),
      ports: callerPorts.ports,
    });
    callee = createCallPeer({
      role: "callee",
      send: (data) => caller.receive(data),
      onRemoteStream: () => {},
      onState: (s) => states.push(`callee:${s}`),
      ports: calleePorts.ports,
    });

    await caller.prepare([{ urls: "turn:turn.example:3478?transport=udp" }]);
    const callerPc = FakePc.last[0] as FakePc;
    expect(callerPc.config.iceTransportPolicy).toBe("relay");
    // العرضُ والمرشَّحُ يصلانِ المتلقّي قبلَ أن يجهزَ ⇒ يُصفّانِ ولا يضيعان.
    await caller.offer();
    callerPc.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: "c1", sdpMid: "0" }) } });
    await tick();
    await callee.prepare([{ urls: "turn:turn.example:3478?transport=udp" }]);
    await tick();
    const calleePc = FakePc.last[1] as FakePc;
    expect(calleePc.remote?.sdp).toBe("OFFER");
    expect(calleePc.candidates).toEqual([{ candidate: "c1", sdpMid: "0" }]);
    expect(callerPc.remote?.sdp).toBe("ANSWER");

    callerPc.connect();
    expect(states).toContain("caller:connected");

    caller.setMuted(true);
    expect(callerPorts.streams[0]?.tracks[0]?.enabled).toBe(false);

    caller.close();
    callee.close();
    expect(callerPc.closed).toBe(true);
    expect(callerPorts.streams[0]?.tracks[0]?.stopped).toBe(true);
    expect(calleePorts.streams[0]?.tracks[0]?.stopped).toBe(true);
  });

  it("الردُّ قبلَ جهوزيّةِ الميكروفون: العرضُ يُؤجَّلُ ثمّ يُرسَل", async () => {
    FakePc.last = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { ports } = fakePorts(async () => {
      await gate;
      return new FakeStream() as unknown as MediaStream;
    });
    const sent: Record<string, unknown>[] = [];
    const caller = createCallPeer({
      role: "caller",
      send: (d) => sent.push(d),
      onRemoteStream: () => {},
      onState: () => {},
      ports,
    });
    const preparing = caller.prepare([]);
    await caller.offer(); // الآخرُ ردَّ والميكروفونُ لم يجهز.
    expect(sent).toEqual([]);
    release();
    await preparing;
    expect(sent).toEqual([{ type: "offer", sdp: "OFFER" }]);
  });

  it("رفضُ الميكروفونِ يُقرأُ «denied» ولا اتّصالَ يُنشأ", async () => {
    FakePc.last = [];
    const { ports } = fakePorts(async () => {
      const error = new Error("no");
      error.name = "NotAllowedError";
      throw error;
    });
    const peer = createCallPeer({
      role: "caller",
      send: () => {},
      onRemoteStream: () => {},
      onState: () => {},
      ports,
    });
    const error = await peer.prepare([]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CallMicError);
    expect((error as CallMicError).reason).toBe("denied");
    expect(FakePc.last.length).toBe(0);
  });

  it("المتلقّي لا يُرسِلُ عرضاً، والإغلاقُ أثناءَ طلبِ الميكروفون يُطفئُه فوراً", async () => {
    FakePc.last = [];
    const sent: unknown[] = [];
    const { ports, streams } = fakePorts();
    const callee = createCallPeer({
      role: "callee",
      send: (d) => sent.push(d),
      onRemoteStream: () => {},
      onState: () => {},
      ports,
    });
    const preparing = callee.prepare([]);
    callee.close();
    await preparing;
    await callee.offer();
    expect(sent).toEqual([]);
    expect(streams[0]?.tracks[0]?.stopped).toBe(true);
    expect(FakePc.last.length).toBe(0);
  });

  it("الميكروفونُ لا يُطلَبُ إلّا في وحدةِ النظير (بضغطةٍ من المستخدم)", () => {
    for (const file of ["./OrderChat.tsx", "./OrderCall.tsx"]) {
      expect(read(file).replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/getUserMedia/);
    }
  });
});
