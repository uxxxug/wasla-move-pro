/**
 * الغرض: `WR-73` (ADR 0335) — وسائطُ المحادثةِ المباشرةِ في الواجهة:
 *   ١. منفذُ `/v1/direct` يحملُ الرفعَ والرابط، والأزرارُ تتبعُ قدرةَ الخادمِ (`media.enabled`) وحدَها.
 *   ٢. حدُّ الفيديو من الخادم (30 ثانية) لا من محادثةِ الطلب.
 *   ٣. المرفقُ المنتهي عنصرٌ نائبٌ «انتهت مدّته» بلا رابطٍ ولا وسيطٍ مكسور، في الأنواعِ الثلاثة.
 *   ٤. سلامةُ القيادة: السائقُ في «عملائي» يمرُّ ببوابةِ السلامة، ولا تشغيلَ تلقائيًّا، ولا حسّاسات.
 *   ٥. لا مستنداتٍ: لا منتقيَ ملفّاتٍ عامًّا ولا نوعَ `document`.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/direct
 *
 * حدٌّ معلَن: لا بيئةَ DOM في المستودع؛ يُقاسُ التحويلُ والترميزُ الساكنُ والتوصيل. لا Telegram WebView حقيقيّ.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatImage, ChatVideo, ChatVoice } from "../chat/ChatMedia.tsx";
import type { OrderChatLabels } from "../chat/OrderChat.tsx";
import {
  applyThread,
  type ChatMessage,
  type ChatWireMessage,
  type ChatWireThread,
  directChatApi,
  fromWireMessage,
  productionChatApi,
} from "../chat/order-chat-client.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const labels = new Proxy({} as OrderChatLabels, {
  get: (_t, key) => (typeof key === "string" ? `«${key}»` : undefined),
});

const ATTACHMENT_ID = "66666666-7777-4888-8999-aaaaaaaaaaaa";

function wireDirectThread(over: Partial<ChatWireThread> = {}): ChatWireThread {
  return {
    order: {
      id: "11111111-2222-4333-8444-555555555555",
      service: "ride",
      status: "direct",
      writable: true,
    },
    my_role: "driver",
    counterpart: { first_name: "ريم" },
    messages: [],
    last_seq: 0,
    my_last_read_seq: 0,
    counterpart_last_read_seq: 0,
    unread: 0,
    media: {
      enabled: true,
      image_max_bytes: 5 * 1024 * 1024,
      voice_max_bytes: 5 * 1024 * 1024,
      voice_max_ms: 120_000,
      video_max_bytes: 20 * 1024 * 1024,
      video_max_ms: 30_000,
    },
    ...over,
  } as ChatWireThread;
}

function wireMedia(kind: "image" | "voice" | "video", available: boolean): ChatWireMessage {
  return {
    id: `m-${kind}`,
    seq: 3,
    sender_role: "rider",
    mine: false,
    client_message_id: null,
    body: kind === "image" ? "📷" : kind === "voice" ? "🎤" : "🎬",
    created_at: "2026-12-02T10:00:00Z",
    kind,
    location: null,
    attachment: {
      id: ATTACHMENT_ID,
      kind,
      mime_type: kind === "image" ? "image/jpeg" : kind === "voice" ? "audio/webm" : "video/mp4",
      byte_size: 2048,
      width: kind === "voice" ? null : 640,
      height: kind === "voice" ? null : 360,
      duration_ms: kind === "image" ? null : 12_000,
      available,
    },
  } as ChatWireMessage;
}

const att = (m: ChatMessage) => m.attachment as NonNullable<ChatMessage["attachment"]>;

describe("WR-73 — منفذُ المحادثةِ المباشرةِ وقدرةُ الخادم", () => {
  it("المنفذُ المباشرُ يحملُ الرفعَ والرابطَ كمحادثةِ الطلب، بلا مكالماتٍ جديدة", () => {
    expect(typeof directChatApi.uploadMedia).toBe("function");
    expect(typeof directChatApi.attachmentUrl).toBe("function");
    expect(typeof productionChatApi.uploadMedia).toBe("function");
    const source = read("../chat/order-chat-client.ts");
    expect(source).toContain('const directChatBase = chatApiAt("/v1/direct");');
  });

  it("الأزرارُ تتبعُ `media.enabled` من الخادم: مطفأٌ ⇒ لا أزرار", () => {
    expect(applyThread(null, wireDirectThread()).media.enabled).toBe(true);
    const off = applyThread(
      null,
      wireDirectThread({
        media: { enabled: false, image_max_bytes: 0, voice_max_bytes: 0, voice_max_ms: 0 },
      }),
    );
    expect(off.media.enabled).toBe(false);
    expect(read("../chat/OrderChat.tsx")).toContain(
      "const mediaOn = writable && snapshot?.media.enabled === true && api.uploadMedia !== undefined;",
    );
  });

  it("حدُّ الفيديو من الخادم: 30 ثانية و20 MiB", () => {
    const snapshot = applyThread(null, wireDirectThread());
    expect(snapshot.media.videoMaxMs).toBe(30_000);
    expect(snapshot.media.videoMaxBytes).toBe(20 * 1024 * 1024);
  });

  it("المسجِّلُ الآليُّ يتوقّفُ قبلَ الحدِّ بهامشٍ في المباشرةِ وحدَها، والحدُّ المعروضُ لا يتغيّر", () => {
    const panel = read("./DirectThreadPanel.tsx");
    const chat = read("../chat/OrderChat.tsx");
    const camera = read("../chat/ChatCamera.tsx");
    expect(panel).toContain("const DIRECT_RECORDING_HEADROOM_MS = 750;");
    expect(panel).toContain("recordingHeadroomMs={DIRECT_RECORDING_HEADROOM_MS}");
    // محادثةُ الطلب: الافتراضيُّ صفر ⇒ سلوكُها كما كان.
    expect(chat).toContain("recordingHeadroomMs = 0,");
    expect(chat).toContain(
      "(snapshotRef.current?.media.voiceMaxMs || 120_000) - recordingHeadroomMs",
    );
    expect(chat).toContain("videoMaxMs={snapshot?.media.videoMaxMs ?? 0}");
    expect(camera).toContain("recordMaxMs = videoMaxMs,");
    expect(camera).toContain("maxMs: recordMaxMs,");
  });
});

describe("WR-73 — المرفقُ المنتهي عنصرٌ نائب", () => {
  it("الصورةُ والصوتُ والفيديو بعدَ الانتهاء: «انتهت مدّته» بلا وسيطٍ ولا رابط", () => {
    const image = fromWireMessage(wireMedia("image", false));
    const voice = fromWireMessage(wireMedia("voice", false));
    const video = fromWireMessage(wireMedia("video", false));
    for (const m of [image, voice, video]) expect(att(m).available).toBe(false);
    const html = [
      renderToStaticMarkup(<ChatImage attachment={att(image)} getLink={null} labels={labels} />),
      renderToStaticMarkup(
        <ChatVoice attachment={att(voice)} durationMs={12_000} getLink={null} labels={labels} />,
      ),
      renderToStaticMarkup(
        <ChatVideo attachment={att(video)} durationMs={12_000} getLink={null} labels={labels} />,
      ),
    ];
    for (const markup of html) {
      expect(markup).toContain("«mediaExpired»");
      expect(markup).not.toMatch(/<img|<audio|<video|\/v1\/direct\/media\//);
      expect(markup).not.toMatch(/autoplay/i);
    }
  });

  it("المتاحُ قبلَ الطلبِ لا يضمِّنُ رابطًا في الترميز، ولا يُشغَّلُ تلقائيًّا", () => {
    const video = fromWireMessage(wireMedia("video", true));
    const markup = renderToStaticMarkup(
      <ChatVideo
        attachment={att(video)}
        durationMs={12_000}
        getLink={async () => ({
          url: "/v1/direct/media/x",
          expiresAt: "2099-01-01T00:00:00Z",
          mimeType: "video/mp4",
        })}
        labels={labels}
      />,
    );
    expect(markup).not.toContain("/v1/direct/media/");
    expect(markup).not.toMatch(/autoplay/i);
  });
});

describe("WR-73 — سلامةُ القيادةِ ولا مستندات", () => {
  it("السائقُ في «عملائي» يمرُّ ببوابةِ السلامةِ نفسِها قبلَ أوّلِ وسيط", () => {
    expect(read("../driver/clients/ClientsScreen.tsx")).toContain(
      "chatLabels={driverChatLabels(t)}",
    );
    expect(read("../driver/job/driver-chat-labels.ts")).toContain("driverSafetyGate:");
    expect(read("../chat/OrderChat.tsx")).toContain(
      "const needsSafetyAck = isDriver && !safetyAcked && labels.driverSafetyGate !== undefined;",
    );
  });

  it("لا حسّاساتِ حركةٍ ولا تشغيلَ تلقائيًّا في الغرفةِ ووسائطِها", () => {
    for (const path of [
      "../chat/ChatMedia.tsx",
      "../chat/OrderChat.tsx",
      "./DirectThreadPanel.tsx",
    ]) {
      const source = read(path);
      expect(source).not.toMatch(
        /DeviceMotionEvent|devicemotion|Accelerometer|watchPosition\([^)]*speed/,
      );
      expect(source).not.toMatch(/\bautoPlay\b|autoplay=/);
    }
  });

  it("لا منتقيَ ملفّاتٍ عامًّا: المدخلاتُ صورٌ وفيديو وصوتٌ وحدَها", () => {
    const chat = read("../chat/OrderChat.tsx");
    const accepts = [...chat.matchAll(/accept="([^"]+)"/g)].map((m) => m[1] ?? "");
    expect(accepts.length).toBeGreaterThan(0);
    for (const accept of accepts) {
      for (const type of accept.split(",")) expect(type.trim()).toMatch(/^(image|video|audio)\//);
    }
    expect(chat).not.toMatch(/"document"/);
  });
});
