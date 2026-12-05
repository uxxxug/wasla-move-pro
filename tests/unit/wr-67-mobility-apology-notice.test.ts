/**
 * الغرض: معالجُ إخطارِ المالكِ باعتذارِ السائقِ الطارئ (`WR-67` · ADR 0329) — قرارٌ منطقيٌّ خالصٌ بلا قاعدة:
 *   يطوي اليومَ الذي لم يعد مُسلَّمًا، ويطوي غيابَ المحادثة، ويرسلُ ببوتِ دورِ المالكِ نصًّا باسمِ الجدولِ
 *   وحدَه (لا سببَ ولا اسمَ سائق) وزرًّا إلى «شبكتي»، ويُعيدُ الفشلَ للمحاولة. والنوعُ مُعلَنٌ في الإعداد
 *   برتبةٍ مرتفعةٍ لا حرجة، وسياسةٍ `critical`، ونصوصُه في اللغاتِ الثلاث.
 *   والإيداعُ والإغناءُ الحيُّ يُقاسانِ في `tests/integration/wr-67-mobility-apology-notice.test.ts`.
 * الحالة: منفّذ فعلياً — 2026-12-01.
 * ينتمي إلى: tests/unit
 */
import { describe, expect, it } from "bun:test";
import type { Keyboard } from "../../packages/application/bots/types.ts";
import {
  createMobilityApologyNoticeHandler,
  mobilityApologyKeyboard,
  mobilityApologyText,
} from "../../packages/application/network/deliver-mobility-apology-notice.ts";
import {
  NOTIFICATION_KINDS,
  SEEDED_NOTIFICATION_CHANNELS,
} from "../../packages/shared/config/notification-kinds.ts";
import {
  NOTIFICATION_KIND_PRIORITY,
  priorityClassOfKind,
} from "../../packages/shared/config/traffic-priority.ts";
import ar from "../../packages/shared/i18n/ar.json" with { type: "json" };
import en from "../../packages/shared/i18n/en.json" with { type: "json" };
import ur from "../../packages/shared/i18n/ur.json" with { type: "json" };
import type { CityId } from "../../packages/shared/kernel/index.ts";

const DAY = "1c7f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1d";
const BASE = "https://app.example.test/";

interface Sent {
  readonly bot: "rider" | "driver";
  readonly chatId: string;
  readonly text: string;
  readonly keyboard: Keyboard | null;
}

function senders(sent: Sent[], outcome: "ok" | "null" | "throw" = "ok") {
  const make = (bot: "rider" | "driver") => ({
    sendReturningId: async (chatId: string, text: string, keyboard: Keyboard | null) => {
      sent.push({ bot, chatId, text, keyboard });
      if (outcome === "throw") throw new TypeError("network");
      return outcome === "null" ? null : "msg-1";
    },
  });
  return { riderSender: make("rider"), driverSender: make("driver") };
}

function delivery(payload: Readonly<Record<string, unknown>>, attempts = 1) {
  return {
    deliveryId: "33333333-3333-4333-8333-333333333333",
    kind: "mobility_driver_apology",
    cityId: "44444444-4444-4444-8444-444444444444" as CityId,
    claimToken: "55555555-5555-4555-8555-555555555555",
    attempts,
    maxAttempts: 3,
    batchLimit: 8,
    requestId: null,
    payload,
  };
}

const FULL = {
  day_id: DAY,
  chat_id: "9001",
  language: "ar",
  recipient_role: "rider",
  label: "مدرسة سارة",
  day_state: "HANDED_OFF_TO_MOVE",
};

function webAppUrl(keyboard: Keyboard | null): string | null {
  if (keyboard === null || keyboard.kind !== "inline") return null;
  const button = keyboard.rows[0]?.[0] as { readonly webAppUrl?: string } | undefined;
  return button?.webAppUrl ?? null;
}

describe("WR-67 — معالجُ إخطارِ المالكِ باعتذارِ السائق", () => {
  it("يومٌ مُسلَّمٌ ومحادثةٌ قائمة ⇒ يُرسَلُ ببوتِ الراكبِ باسمِ الجدولِ وزرٍّ إلى «شبكتي»", async () => {
    const sent: Sent[] = [];
    const events: string[] = [];
    const handler = createMobilityApologyNoticeHandler({
      ...senders(sent),
      miniAppUrl: BASE,
      log: (event) => events.push(event),
    });
    const outcome = await handler(delivery(FULL));
    expect(outcome).toEqual({
      ok: true,
      value: { abandon: false, messageId: "msg-1", failure: null },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.bot).toBe("rider");
    expect(sent[0]?.chatId).toBe("9001");
    expect(sent[0]?.text).toContain("«مدرسة سارة»");
    expect(webAppUrl(sent[0]?.keyboard ?? null)).toContain("favorites");
    expect(events).toEqual([
      "mobility_apology_notice.attempted",
      "mobility_apology_notice.accepted",
    ]);
  });

  it("مالكٌ سائق ⇒ بوتُ السائقِ وزرُّ «شبكتي» في سطحِه", async () => {
    const sent: Sent[] = [];
    const handler = createMobilityApologyNoticeHandler({ ...senders(sent), miniAppUrl: BASE });
    await handler(delivery({ ...FULL, recipient_role: "driver", language: "en" }));
    expect(sent[0]?.bot).toBe("driver");
    expect(sent[0]?.text).toContain("WASLA");
    expect(webAppUrl(sent[0]?.keyboard ?? null)).toContain("clients");
  });

  it("لا نصَّ للسببِ ولا اسمَ للسائقِ في التنبيه ولو حملَتْهما الحمولة", async () => {
    const sent: Sent[] = [];
    const handler = createMobilityApologyNoticeHandler({ ...senders(sent), miniAppUrl: null });
    await handler(delivery({ ...FULL, reason: "سببٌ خاصّ", driver_name: "خالد" }));
    expect(sent[0]?.text).not.toContain("سببٌ خاصّ");
    expect(sent[0]?.text).not.toContain("خالد");
    expect(sent[0]?.keyboard).toBeNull();
  });

  for (const state of ["COMPLETED", "CANCELLED_WITH_REASON", "DRIVER_CONFIRMED", undefined]) {
    it(`حالُ اليومِ ${String(state)} ⇒ يُطوى «غيرَ مطلوب» بلا إرسال`, async () => {
      const sent: Sent[] = [];
      const handler = createMobilityApologyNoticeHandler({ ...senders(sent), miniAppUrl: BASE });
      const outcome = await handler(delivery({ ...FULL, day_state: state }));
      expect(sent).toHaveLength(0);
      expect(outcome.ok && outcome.value.undeliverableReason).toBe(
        "TELEGRAM_DELIVERY_NOT_REQUIRED",
      );
    });
  }

  it("لا محادثةَ (يومٌ محذوفٌ أو مالكٌ ممحوّ) ⇒ يُطوى «غيرَ متاح» بلا إرسال", async () => {
    const sent: Sent[] = [];
    const handler = createMobilityApologyNoticeHandler({ ...senders(sent), miniAppUrl: BASE });
    for (const payload of [
      { ...FULL, chat_id: null },
      { ...FULL, chat_id: "" },
      { ...FULL, recipient_role: null },
    ]) {
      const outcome = await handler(delivery(payload));
      expect(outcome.ok && outcome.value.undeliverableReason).toBe("TELEGRAM_DELIVERY_UNAVAILABLE");
    }
    expect(sent).toHaveLength(0);
  });

  it("حمولةٌ بلا `day_id` ⇒ هجرٌ نهائيّ", async () => {
    const handler = createMobilityApologyNoticeHandler({ ...senders([]), miniAppUrl: BASE });
    const outcome = await handler(delivery({ ...FULL, day_id: undefined }));
    expect(outcome.ok && outcome.value.abandon).toBe(true);
  });

  it("رفضُ تيليجرام أو عطبُ الشبكة ⇒ فشلٌ يُعاد، والأخيرُ يُسجَّلُ نهائيًّا", async () => {
    for (const [mode, failure] of [
      ["null", "TELEGRAM_REJECTED"],
      ["throw", "TypeError"],
    ] as const) {
      const events: string[] = [];
      const handler = createMobilityApologyNoticeHandler({
        ...senders([], mode),
        miniAppUrl: BASE,
        log: (event) => events.push(event),
      });
      const retry = await handler(delivery(FULL, 1));
      expect(retry.ok && retry.value.failure).toBe(failure);
      expect(events).toContain("mobility_apology_notice.send_failed");
      const last = await handler(delivery(FULL, 3));
      expect(last.ok && last.value.messageId).toBeNull();
      expect(events).toContain("mobility_apology_notice.final_failure");
    }
  });

  it("النصُّ بلا اسمٍ يقعُ على الصيغةِ العامّة، والاسمُ يُقتطَعُ عندَ حدِّه", () => {
    expect(mobilityApologyText(null, "ar")).toBe(ar["mobility.driver_apology_notice_unnamed"]);
    expect(mobilityApologyText("   ", "en")).toBe(en["mobility.driver_apology_notice_unnamed"]);
    expect(mobilityApologyText("x".repeat(90), "ar")).toContain(`«${"x".repeat(60)}»`);
    expect(mobilityApologyKeyboard(null, "rider", "ar")).toBeNull();
  });
});

describe("WR-67 — إعلانُ النوعِ ونصوصُه", () => {
  it("النوعُ معلَنٌ بسياسةٍ `critical` ورتبةٍ مرتفعةٍ لا حرجة (لا يسبقُ الاستغاثة)", () => {
    expect(NOTIFICATION_KINDS).toContain("mobility_driver_apology");
    expect(SEEDED_NOTIFICATION_CHANNELS.mobility_driver_apology).toBe("critical");
    expect(NOTIFICATION_KIND_PRIORITY.mobility_driver_apology).toBe("high");
    expect(priorityClassOfKind("safety_incident")).toBe("critical");
  });

  it("النصوصُ الثلاثةُ في اللغاتِ الثلاث، والإنجليزيّةُ تكتبُ «WASLA»", () => {
    const keys = [
      "mobility.driver_apology_notice",
      "mobility.driver_apology_notice_unnamed",
      "mobility.driver_apology_open_button",
    ] as const;
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      for (const key of keys) expect(typeof dict[key]).toBe("string");
      expect(dict["mobility.driver_apology_notice"]).toContain("{label}");
    }
    expect(en["mobility.driver_apology_notice"]).toContain("WASLA");
    expect(en["mobility.driver_apology_notice_unnamed"]).toContain("WASLA");
  });
});
