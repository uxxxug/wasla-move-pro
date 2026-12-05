/**
 * الغرض: `WR-52` (ADR 0314) — تنبيهُ المحادثةِ يسمّي نوعَ الرسالة (صورة، صوت، فيديو، موقع،
 *   مكالمةٌ فائتة، مكالمةٌ واردةٌ الآن) ببوتِ المستقبِل وبلغتِه — بلا نصِّ الرسالةِ أبداً، ونوعٌ
 *   غريبٌ أو غائبٌ يسقطُ إلى التنبيهِ العامّ.
 * الحالة: اختبار فعلي.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, test } from "bun:test";
import {
  chatMessageNoticeText,
  chatNoticeKindOf,
  createChatMessageNoticeHandler,
} from "../../packages/application/dispatch/deliver-chat-message-notice.ts";
import type { OutboxDelivery } from "../../packages/application/notification/deliver-notification.ts";

const ORDER = "5c6a72c2-34b3-4b21-9cec-592f63d828c9";
const KINDS = ["image", "voice", "video", "location", "call_missed", "call_ringing"] as const;

function delivery(payload: Record<string, unknown>): OutboxDelivery {
  return {
    deliveryId: "d-1",
    kind: "order_chat_message",
    cityId: "c-1" as OutboxDelivery["cityId"],
    claimToken: "tok",
    attempts: 1,
    maxAttempts: 3,
    batchLimit: 1,
    requestId: null,
    payload,
  };
}

describe("WR-52 — تنبيهٌ يسمّي نوعَ الرسالة", () => {
  test("كلُّ نوعٍ له نصٌّ مترجَمٌ في اللغاتِ الثلاث للطرفَين، يختلفُ عن العامِّ ويحملُ رقمَ الطلب", () => {
    for (const language of ["ar", "en", "ur"]) {
      for (const role of ["rider", "driver"] as const) {
        const generic = chatMessageNoticeText(role, ORDER, language);
        const seen = new Set<string>([generic]);
        for (const kind of KINDS) {
          const text = chatMessageNoticeText(role, ORDER, language, kind);
          expect(text).toContain("#5c6a72c2");
          // مفتاحٌ مفقودٌ يُعادُ اسمُه حرفيّاً — فلا `chat.notice_` في النصّ.
          expect(text).not.toContain("chat.notice_");
          expect(seen.has(text)).toBe(false);
          seen.add(text);
        }
      }
    }
  });

  test("الراكبُ يُنبَّهُ «من السائق» والسائقُ «من العميل»", () => {
    expect(chatMessageNoticeText("rider", ORDER, "ar", "call_ringing")).toContain(
      "السائق يتصل بك الآن",
    );
    expect(chatMessageNoticeText("driver", ORDER, "ar", "call_missed")).toContain(
      "فاتتك مكالمة من العميل",
    );
    expect(chatMessageNoticeText("driver", ORDER, "en", "image")).toContain(
      "customer sent you a photo",
    );
  });

  test("نوعٌ غريبٌ أو غائبٌ أو «text» ⇒ التنبيهُ العامّ", () => {
    expect(chatNoticeKindOf("text")).toBeNull();
    expect(chatNoticeKindOf("call")).toBeNull();
    expect(chatNoticeKindOf(undefined)).toBeNull();
    expect(chatNoticeKindOf("<b>x</b>")).toBeNull();
    expect(chatNoticeKindOf("video")).toBe("video");
  });

  test("المعالجُ يرسلُ نصَّ النوعِ ببوتِ المستقبِل ولا يضعُ نصَّ الرسالةِ ولو وُجدَ في الحمولة", async () => {
    const sent: { chatId: string; text: string }[] = [];
    const logs: { event: string; meta: Record<string, unknown> }[] = [];
    const sender = {
      sendReturningId: async (chatId: string, text: string) => {
        sent.push({ chatId, text });
        return "m-1";
      },
    };
    const handler = createChatMessageNoticeHandler({
      riderSender: sender,
      driverSender: { sendReturningId: async () => "x" },
      miniAppUrl: "https://app.example/",
      log: (event, meta) => logs.push({ event, meta }),
    });
    const result = await handler(
      delivery({
        order_id: ORDER,
        recipient_role: "rider",
        chat_id: "777",
        language: "ar",
        order_status: "in_progress",
        message_kind: "call_ringing",
        body: "SECRET-TEXT",
      }),
    );
    expect(result.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("يتصل بك الآن");
    expect(sent[0]?.text).not.toContain("SECRET-TEXT");
    const attempted = logs.find((l) => l.event === "order_chat_notice.attempted");
    expect(attempted?.meta.message_kind).toBe("call_ringing");
    expect(JSON.stringify(logs)).not.toContain("777");
  });

  test("المقروءُ يُطوى ولو كانَ مكالمةً فائتة (المستقبِلُ رآها داخلَ التطبيق)", async () => {
    const handler = createChatMessageNoticeHandler({
      riderSender: { sendReturningId: async () => "m" },
      driverSender: { sendReturningId: async () => "m" },
      miniAppUrl: null,
    });
    const result = await handler(
      delivery({
        order_id: ORDER,
        recipient_role: "driver",
        chat_id: "1",
        order_status: "matched",
        read: true,
        message_kind: "call_missed",
      }),
    );
    expect(result.ok && result.value.undeliverable).toBe(true);
  });
});
