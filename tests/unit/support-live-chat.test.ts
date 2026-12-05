/**
 * الغرض: محادثةُ الدعمِ المباشرةُ (ADR 0312) — روابطُ «فتح محادثة»، وكونسولُ بوتِ الدعمِ، وترحيلُ
 *   ردِّ المستخدمِ من بوتِه، وويبهوكُ بوتِ الدعمِ بسرِّه وحدِّه، وأزرارُ البطاقاتِ الثلاثِ، والإعداد.
 * الحالة: اختبار فعلي — بلا شبكةٍ ولا قاعدة (المخزنُ مزدوجٌ في الذاكرة).
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { createMemoryRateLimiter } from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { createSupportWebhookRoutes } from "../../apps/gateway/src/routes/support-webhook.ts";
import {
  handleSurfaceUpdate,
  type SurfacePorts,
} from "../../packages/application/bots/miniapp-surface.ts";
import { INITIAL_STATE, type Keyboard } from "../../packages/application/bots/types.ts";
import {
  createLiveChatConsole,
  type LiveChatMessenger,
  type LiveChatOpened,
  type LiveChatStore,
} from "../../packages/application/support/live-chat.ts";
import {
  liveChatDeepLink,
  normaliseBotUsername,
  parseLiveChatPayload,
} from "../../packages/application/support/live-chat-links.ts";
import type { SupportTicket } from "../../packages/domain/dispute/entity.ts";
import { createEscalationGroupPublisher } from "../../packages/infrastructure/notification/telegram-negotiation-notifier.ts";
import { createSafetyCardPublisher } from "../../packages/infrastructure/notification/telegram-safety-notifier.ts";
import { createSupportCardPublisher } from "../../packages/infrastructure/notification/telegram-support-notifier.ts";
import { tryLoadConfig } from "../../packages/shared/config/index.ts";
import { t } from "../../packages/shared/i18n/index.ts";
import { ok } from "../../packages/shared/result/index.ts";

const BOT = "channel_wasla_bot";
const TICKET = "abcdef12-0000-4000-8000-000000000001";
const CONV = "c0ffee00-0000-4000-8000-000000000002";
const USER = "0a0a0a0a-0000-4000-8000-000000000003";
const STAFF = "1001";
const tr = t("ar");

describe("روابطُ «فتح محادثة»", () => {
  it("رابطٌ عميقٌ صالحٌ يُفَكُّ إلى هدفِه نفسِه", () => {
    const link = liveChatDeepLink(`@${BOT}`, { kind: "t", id: TICKET.toUpperCase() });
    expect(link).toBe(`https://t.me/${BOT}?start=t_${TICKET}`);
    const payload = new URL(link ?? "").searchParams.get("start");
    expect(payload?.length).toBeLessThanOrEqual(64);
    expect(parseLiveChatPayload(payload)).toEqual({ kind: "t", id: TICKET });
  });

  it("لا بوتَ أو معرّفٌ فاسدٌ ⇒ لا رابطَ (فلا زرّ)", () => {
    expect(liveChatDeepLink(null, { kind: "t", id: TICKET })).toBeNull();
    expect(liveChatDeepLink("a b", { kind: "t", id: TICKET })).toBeNull();
    expect(liveChatDeepLink(BOT, { kind: "t", id: "not-a-uuid" })).toBeNull();
    expect(parseLiveChatPayload("ref_ABC")).toBeNull();
    expect(parseLiveChatPayload(`x_${TICKET}`)).toBeNull();
    expect(normaliseBotUsername("@ok_bot")).toBe("ok_bot");
  });
});

// ---------------------------------------------------------------------------
// مخزنٌ مزدوجٌ يحاكي قواعدَ الدوالِّ: موظّفٌ واحدٌ، ومحادثةٌ واحدةٌ مع راكب.

interface FakeState {
  focus: string | null;
  open: boolean;
  staffMessages: { body: string; updateId: number | null }[];
  delivery: Record<string, string>;
  seenUpdates: Set<number>;
  finds: string[];
}

function opened(): LiveChatOpened {
  return {
    conversationId: CONV,
    created: true,
    user: {
      id: USER,
      fullName: "عميل سالم",
      phone: "0500000003",
      username: "salem",
      telegramId: "3001",
      language: "en",
      role: "rider",
      audience: "rider",
      isBlocked: false,
      joinedAt: new Date("2026-10-01T00:00:00Z"),
      lastActivity: null,
      verification: null,
      available: null,
    },
    ticket: {
      id: TICKET,
      reference: "SUP-1",
      type: "ride_dispute",
      status: "open",
      message: "تأخر السائق",
    },
    incident: null,
    order: null,
    recent: [],
  };
}

function fakeStore(state: FakeState): LiveChatStore {
  return {
    isStaff: async (id) => id === STAFF,
    open: async (staff, target) => {
      if (staff !== STAFF) return { ok: false, error: "ACTOR_NOT_AUTHORIZED" };
      if (target.id !== TICKET && target.id !== CONV && target.id !== USER) {
        return { ok: false, error: "TARGET_NOT_FOUND" };
      }
      state.focus = CONV;
      state.open = true;
      return { ok: true, value: opened() };
    },
    staffMessage: async (_staff, body, updateId) => {
      if (state.focus === null || !state.open) return { ok: false, error: "NO_FOCUS" };
      if (updateId !== null && state.seenUpdates.has(updateId)) {
        return {
          ok: true,
          value: {
            duplicate: true,
            messageId: null,
            conversationId: CONV,
            audience: null,
            userTelegramId: null,
            userLanguage: "en",
            userName: "عميل سالم",
          },
        };
      }
      if (updateId !== null) state.seenUpdates.add(updateId);
      state.staffMessages.push({ body, updateId });
      return {
        ok: true,
        value: {
          duplicate: false,
          messageId: `m${state.staffMessages.length}`,
          conversationId: CONV,
          audience: "rider",
          userTelegramId: "3001",
          userLanguage: "en",
          userName: "عميل سالم",
        },
      };
    },
    userMessage: async (tg, audience) => {
      if (!state.open || tg !== "3001" || audience !== "rider") {
        return { ok: false, error: "NO_CONVERSATION" };
      }
      return {
        ok: true,
        value: {
          duplicate: false,
          messageId: "u1",
          conversationId: CONV,
          userName: "عميل سالم",
          userPhone: "0500000003",
          audience: "rider",
          staffTelegramIds: [STAFF],
        },
      };
    },
    markDelivery: async (id, status) => {
      state.delivery[id] = status;
    },
    close: async () => {
      state.open = false;
      state.focus = null;
      return {
        ok: true,
        value: {
          conversationId: CONV,
          audience: "rider",
          userTelegramId: "3001",
          userLanguage: "en",
          userName: "عميل سالم",
        },
      };
    },
    listOpen: async () => ({
      ok: true,
      value: {
        focus: state.focus,
        items: state.open
          ? [
              {
                id: CONV,
                audience: "rider",
                fullName: "عميل سالم",
                phone: "0500000003",
                lastMessageAt: new Date(),
                lastDirection: "user",
              },
            ]
          : [],
      },
    }),
    findUsers: async (_staff, query) => {
      state.finds.push(query);
      return {
        ok: true,
        value: [{ id: USER, fullName: "عميل سالم", phone: "0500000003", audience: "rider" }],
      };
    },
    inactive: async (_staff, audience, days) => ({
      ok: true,
      value: {
        days,
        total: 1,
        items: [{ id: USER, fullName: "كابتن", phone: null, audience, lastActivity: null }],
      },
    }),
  };
}

interface Sent {
  readonly to: "staff" | "user";
  readonly chatId: string;
  readonly text: string;
  readonly keyboard: Keyboard | null;
}

function harness(options: { userDelivery?: boolean } = {}) {
  const state: FakeState = {
    focus: null,
    open: false,
    staffMessages: [],
    delivery: {},
    seenUpdates: new Set(),
    finds: [],
  };
  const sent: Sent[] = [];
  const messenger: LiveChatMessenger = {
    toStaff: async (chatId, text, keyboard) => {
      sent.push({ to: "staff", chatId, text, keyboard });
      return true;
    },
    toUser: async (_audience, chatId, text) => {
      sent.push({ to: "user", chatId, text, keyboard: null });
      return options.userDelivery ?? true;
    },
  };
  const console = createLiveChatConsole({ store: fakeStore(state), messenger });
  let updateId = 100;
  const say = (text: string, from = STAFF, chatType = "private") =>
    console.handleStaffUpdate({
      update_id: ++updateId,
      message: {
        chat: { id: Number(from), type: chatType },
        from: { id: Number(from) },
        text,
      },
    });
  const press = (data: string, from = STAFF) =>
    console.handleStaffUpdate({
      update_id: ++updateId,
      callback_query: {
        id: "cb",
        from: { id: Number(from) },
        data,
        message: { chat: { id: Number(from), type: "private" } },
      },
    });
  return { state, sent, console, say, press };
}

function urls(keyboard: Keyboard | null): string[] {
  return keyboard?.kind === "inline"
    ? keyboard.rows.flat().flatMap((b) => (b.url === undefined ? [] : [b.url]))
    : [];
}

describe("كونسولُ بوتِ الدعم", () => {
  it("زرُّ البطاقةِ (/start t_<id>) يفتحُ المحادثةَ ويعرضُ بطاقةَ المستخدمِ وأزرارَها", async () => {
    const h = harness();
    await h.say(`/start t_${TICKET}`);
    const card = h.sent.at(-1);
    expect(card?.to).toBe("staff");
    expect(card?.text).toContain("عميل سالم");
    expect(card?.text).toContain("0500000003");
    expect(card?.text).toContain("SUP-1");
    const data =
      card?.keyboard?.kind === "inline" ? card.keyboard.rows.flat().map((b) => b.data) : [];
    expect(data).toContain(`lc:x:${CONV}`);
  });

  it("النصُّ الحرُّ يصلُ المستخدمَ ببوتِه بلغتِه، ويُعلَّمُ مسلَّماً، ويُقَرُّ للموظّف", async () => {
    const h = harness();
    await h.say(`/start t_${TICKET}`);
    await h.say("مرحباً، نعتذر عن التأخير");
    const toUser = h.sent.filter((s) => s.to === "user");
    expect(toUser).toHaveLength(1);
    expect(toUser[0]?.chatId).toBe("3001");
    expect(toUser[0]?.text).toBe(
      t("en")("support_chat.user_incoming", { text: "مرحباً، نعتذر عن التأخير" }),
    );
    expect(h.state.delivery.m1).toBe("sent");
    expect(h.sent.at(-1)?.text).toBe(tr("support_chat.sent_ok", { name: "عميل سالم" }));
  });

  it("تعذُّرُ الإيصالِ يُقالُ للموظّفِ ويُعلَّمُ فاشلاً", async () => {
    const h = harness({ userDelivery: false });
    await h.say(`/start t_${TICKET}`);
    await h.say("هل ما زلت تحتاج مساعدة؟");
    expect(h.state.delivery.m1).toBe("failed");
    expect(h.sent.at(-1)?.text).toBe(tr("support_chat.sent_failed", { name: "عميل سالم" }));
  });

  it("بلا محادثةٍ حاليّةٍ لا يُرسَلُ شيءٌ لأحدٍ", async () => {
    const h = harness();
    await h.say("نص بلا محادثة");
    expect(h.sent.filter((s) => s.to === "user")).toHaveLength(0);
    expect(h.sent.at(-1)?.text).toBe(tr("support_chat.error_no_focus"));
  });

  it("غيرُ الموظّفِ يُرَدُّ، والقروبُ يُتجاهَلُ كلّيّاً", async () => {
    const h = harness();
    await h.say(`/start t_${TICKET}`, "2001");
    expect(h.sent.at(-1)?.text).toBe(tr("support_chat.not_staff"));
    const before = h.sent.length;
    await h.say("مرحبا", STAFF, "supergroup");
    expect(h.sent.length).toBe(before);
  });

  it("زرُّ «بحث» يجعلُ النصَّ التاليَ عبارةَ بحثٍ لا رسالةً للمستخدمِ الحاليّ", async () => {
    const h = harness();
    await h.say(`/start t_${TICKET}`);
    await h.say(tr("support_chat.menu_find"));
    await h.say("0551234567");
    expect(h.state.finds).toEqual(["0551234567"]);
    expect(h.state.staffMessages).toHaveLength(0);
    expect(h.sent.filter((s) => s.to === "user")).toHaveLength(0);
  });

  it("إنهاءُ المحادثةِ يُبلِغُ المستخدمَ بلغتِه، وبعدَه لا إرسال", async () => {
    const h = harness();
    await h.say(`/start t_${TICKET}`);
    await h.press(`lc:x:${CONV}`);
    const toUser = h.sent.filter((s) => s.to === "user");
    expect(toUser.at(-1)?.text).toBe(t("en")("support_chat.user_closed"));
    expect(h.sent.at(-1)?.text).toBe(tr("support_chat.end_done", { name: "عميل سالم" }));
    await h.say("رسالة بعد الإغلاق");
    expect(h.state.staffMessages).toHaveLength(0);
  });

  it("قائمةُ غيرِ النشطين تعرضُ زرَّ فتحِ محادثةٍ لكلِّ شخصٍ ومرشّحاتِ الأيام", async () => {
    const h = harness();
    await h.say("/drivers 14");
    const last = h.sent.at(-1);
    expect(last?.text).toContain(tr("support_chat.inactive_title_drivers", { days: 14, total: 1 }));
    const data =
      last?.keyboard?.kind === "inline" ? last.keyboard.rows.flat().map((b) => b.data) : [];
    expect(data).toContain(`lc:u:${USER}`);
    expect(data).toContain("lc:i:d:30");
  });

  it("ردُّ المستخدمِ يصلُ كلَّ موظّفٍ في المحادثةِ بزرِّ الردّ", async () => {
    const h = harness();
    await h.say(`/start t_${TICKET}`);
    const outcome = await h.console.relayFromUser("rider", "3001", "ما زلت أنتظر", 9);
    expect(outcome).toBe("relayed");
    const staff = h.sent.at(-1);
    expect(staff?.chatId).toBe(STAFF);
    expect(staff?.text).toContain("ما زلت أنتظر");
    expect(h.state.delivery.u1).toBe("sent");
    expect(await h.console.relayFromUser("driver", "2001", "x", 10)).toBe("none");
  });
});

describe("سطحُ البوتِ: ردُّ صاحبِ محادثةِ الدعمِ يُرحَّلُ لا يُوجَّهُ إلى التطبيق", () => {
  const ports = (relay: SurfacePorts["supportChatRelay"]): SurfacePorts => ({
    sessions: {
      load: async () => ok(null),
      save: async () => ok(undefined),
      clear: async () => ok(undefined),
    },
    initialState: INITIAL_STATE,
    isRegistered: async () => true,
    ...(relay === undefined ? {} : { supportChatRelay: relay }),
  });
  const update = {
    kind: "text" as const,
    updateId: 5,
    text: "شكراً",
    from: { telegramUserId: "3001", chatId: "3001", languageHint: "ar" },
  };
  const config = { mode: "miniapp" as const, miniAppUrl: "https://app.example.com/" };

  it("relayed ⇒ إقرارٌ قصيرٌ واحد", async () => {
    const seen: string[] = [];
    const replies = await handleSurfaceUpdate(
      "rider",
      update,
      config,
      ports(async (_id, text) => {
        seen.push(text);
        return "relayed";
      }),
      async () => [],
    );
    expect(seen).toEqual(["شكراً"]);
    expect(replies).toHaveLength(1);
    expect(replies[0]?.text).toBe(t("ar")("support_chat.user_relayed"));
  });

  it("none ⇒ السلوكُ القائمُ (دخولُ التطبيق)", async () => {
    const replies = await handleSurfaceUpdate(
      "rider",
      update,
      config,
      ports(async () => "none"),
      async () => [],
    );
    expect(replies.some((r) => r.text === t("ar")("support_chat.user_relayed"))).toBe(false);
    expect(replies.length).toBeGreaterThan(0);
  });
});

describe("ويبهوكُ بوتِ الدعم", () => {
  const SECRET = "support_secret_0123456789_abcdefghijklmn";
  const request = (secret: string, body: unknown) =>
    new Request("http://localhost/webhook/telegram/support/hook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": secret,
      },
      body: JSON.stringify(body),
    });

  it("سرٌّ خاطئٌ ⇒ 401 بلا معالجة · سرٌّ صحيحٌ ⇒ 200 ومعالجةٌ مرّةً واحدةً للتكرار", async () => {
    const handled: unknown[] = [];
    const app = createSupportWebhookRoutes({
      webhookSecret: SECRET,
      console: {
        handleStaffUpdate: async (u) => {
          handled.push(u);
        },
      },
      awaitProcessing: true,
    });
    const update = { update_id: 7, message: { text: "/chats", chat: { id: 1, type: "private" } } };
    expect((await app.fetch(request("wrong", update))).status).toBe(401);
    expect(handled).toHaveLength(0);
    expect((await app.fetch(request(SECRET, update))).status).toBe(200);
    expect((await app.fetch(request(SECRET, update))).status).toBe(200);
    expect(handled).toHaveLength(1);
  });

  it("تحديدُ معدّلِ ويبهوكِ بوتِ الدعم: فوقَ حدِّ صاحبِ التحديثِ ⇒ 429", async () => {
    const app = createSupportWebhookRoutes({
      webhookSecret: SECRET,
      console: { handleStaffUpdate: async () => {} },
      rateLimits: { users: createMemoryRateLimiter({ limit: 2, windowSeconds: 10 }) },
      awaitProcessing: true,
    });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await app.fetch(
        request(SECRET, {
          update_id: 50 + i,
          message: { text: "x", from: { id: 99 }, chat: { id: 99, type: "private" } },
        }),
      );
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 429]);
  });

  it("عطلُ المعالجةِ لا يُسقِطُ الإقرار", async () => {
    const logs: string[] = [];
    const app = createSupportWebhookRoutes({
      webhookSecret: SECRET,
      console: {
        handleStaffUpdate: async () => {
          throw new Error("boom");
        },
      },
      log: (m) => logs.push(m),
      awaitProcessing: true,
    });
    expect((await app.fetch(request(SECRET, { update_id: 1 }))).status).toBe(200);
    expect(logs).toContain("support_chat.update_failed");
  });
});

describe("أزرارُ «فتح محادثة» على بطاقاتِ القروبات", () => {
  const ticket: SupportTicket = {
    id: TICKET,
    type: "ride_dispute",
    status: "open",
    cityName: "جدة",
    message: "تأخر",
    attachmentFileId: null,
    orderId: null,
    orderStatus: null,
    createdAt: new Date("2026-11-16T00:00:00Z"),
    lostAt: null,
    owner: {
      fullName: "راكب",
      phone: "",
      telegramId: "42",
      telegramUsername: null,
      languageCode: "ar",
    },
    subscription: null,
  };

  const supportMarkup = async (bot: string | null) => {
    const seen: { text: string; markup: unknown }[] = [];
    const publisher = createSupportCardPublisher(
      {
        sendReturningId: async (_c: string, text: string, markup: unknown) => {
          seen.push({ text, markup });
          return "1";
        },
        sendPhotoReturningId: async () => "1",
      } as never,
      { liveChatBot: bot },
    );
    await publisher.publish({ groupId: "-1", ticket, actions: ["claim"] });
    return seen[0];
  };

  it("بطاقةُ الدعم: زرُّ رابطٍ إلى المحادثةِ فوقَ «استلام» حينَ يُضبَطُ البوت", async () => {
    const card = await supportMarkup(BOT);
    if (!card) throw new Error("لا بطاقة");
    const rows = (card.markup as { inline_keyboard: { url?: string; callback_data?: string }[][] })
      .inline_keyboard;
    expect(rows[0]?.[0]?.url).toBe(`https://t.me/${BOT}?start=t_${TICKET}`);
    expect(rows[1]?.[0]?.callback_data).toBe(`sup:claim:${TICKET}`);
    expect(card?.text).toContain(tr("support.answer_hint_chat", { ticket_short: "abcdef12" }));
  });

  it("بطاقةُ الدعم بلا بوتِ دعمٍ: كما كانت حرفاً", async () => {
    const card = await supportMarkup(null);
    if (!card) throw new Error("لا بطاقة");
    const rows = (card.markup as { inline_keyboard: unknown[][] }).inline_keyboard;
    expect(rows).toHaveLength(1);
    expect(card?.text).toContain(tr("support.answer_hint", { ticket_short: "abcdef12" }));
  });

  it("بطاقةُ الطوارئ: زرُّ المحادثةِ مع المُبلِّغ", async () => {
    let markup: unknown = null;
    const publisher = createSafetyCardPublisher(
      {
        sendMessage: async (_c, _t, m) => {
          markup = m;
          return "1";
        },
        sendPhoto: async () => null,
        sendLocation: async () => null,
      },
      { liveChatBot: BOT },
    );
    const incident = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeffff0000";
    await publisher.publish({
      deliveryId: "d",
      claimToken: "c",
      groupId: "-1",
      incidentId: incident,
      orderId: null,
      reporterRole: "rider",
      service: "transport",
      status: "pending",
      incidentReason: "sos",
      locationWkt: null,
      maxAttempts: 3,
    });
    const flat = (markup as { inline_keyboard: { url?: string }[][] }).inline_keyboard.flat();
    expect(flat.some((b) => b.url === `https://t.me/${BOT}?start=s_${incident}`)).toBe(true);
  });

  it("بطاقةُ التصعيد: زرُّ المحادثةِ مع العميلِ صاحبِ الطلب", async () => {
    let keyboard: Keyboard | null = null;
    const order = "11111111-2222-4333-8444-555566667777";
    const publisher = createEscalationGroupPublisher(
      {
        sendReturningId: async (_c, _t, k) => {
          keyboard = k;
          return "1";
        },
      },
      { liveChatBot: BOT },
    );
    await publisher.publishEscalation({
      groupId: "-1",
      orderId: order as never,
      cityId: "c" as never,
      service: "transport",
      reason: "no_offers" as never,
      areaLabel: "حي",
      cyclesTried: 3,
    });
    expect(urls(keyboard)).toEqual([`https://t.me/${BOT}?start=o_${order}`]);
  });
});

describe("إعدادُ بوتِ الدعم", () => {
  const base = {
    NODE_ENV: "development",
    PORT: "3000",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    DATABASE_URL: "postgres://localhost/test",
    UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "upstash-token",
    DRIVER_BOT_TOKEN: "123456:driver",
    RIDER_BOT_TOKEN: "654321:rider",
    TELEGRAM_WEBHOOK_SECRET: "abcdefghijklmnopqrstuvwxyz0123456789abcd",
    BOOTSTRAP_ADMIN_TELEGRAM_ID: "123456789",
    RUN_WORKER_IN_GATEWAY: "false",
    RUN_ADMIN_IN_GATEWAY: "false",
    MINIAPP_URL: "https://app.example.com",
  };
  const full = {
    SUPPORT_BOT_TOKEN: "444444:DD-fake-support-token",
    SUPPORT_WEBHOOK_SECRET: "support_secret_0123456789_abcdefghijklmn",
    SUPPORT_BOT_USERNAME: `@${BOT}`,
  };

  it("غيابُها ⇒ لا بوتَ دعمٍ · حضورُها كلِّها ⇒ مُعَدٌّ بلا @", () => {
    const none = tryLoadConfig(base);
    expect(none.ok && none.value.supportBot).toBeNull();
    const r = tryLoadConfig({ ...base, ...full });
    expect(r.ok && r.value.supportBot?.username).toBe(BOT);
  });

  it("بعضُها دونَ بعضٍ أو سرٌّ مكرَّرٌ أو رمزُ بوتٍ آخرَ ⇒ فشلُ إقلاع", () => {
    expect(tryLoadConfig({ ...base, SUPPORT_BOT_TOKEN: full.SUPPORT_BOT_TOKEN }).ok).toBe(false);
    expect(
      tryLoadConfig({ ...base, ...full, SUPPORT_WEBHOOK_SECRET: base.TELEGRAM_WEBHOOK_SECRET }).ok,
    ).toBe(false);
    expect(tryLoadConfig({ ...base, ...full, SUPPORT_BOT_TOKEN: base.DRIVER_BOT_TOKEN }).ok).toBe(
      false,
    );
    expect(tryLoadConfig({ ...base, ...full, SUPPORT_BOT_USERNAME: "bad name" }).ok).toBe(false);
  });
});

describe("الإرسالُ من صفحةِ السائقِ أو العميلِ في اللوحة (sendFromPanel)", () => {
  it("يفتحُ المحادثةَ ويرسلُ للمستخدمِ ببوتِه، ونسخةٌ وأزرارٌ لبوتِ الدعمِ للمسؤول", async () => {
    const h = harness();
    const result = await h.console.sendFromPanel(STAFF, USER, "أهلاً، هل ما زلت معنا؟");
    expect(result).toEqual({ ok: true, delivered: true, userName: "عميل سالم" });
    const toUser = h.sent.filter((s) => s.to === "user");
    expect(toUser).toHaveLength(1);
    expect(toUser[0]?.chatId).toBe("3001");
    expect(h.state.delivery.m1).toBe("sent");
    const copy = h.sent.at(-1);
    expect(copy?.to).toBe("staff");
    expect(copy?.chatId).toBe(STAFF);
    expect(copy?.text).toContain("أهلاً، هل ما زلت معنا؟");
    const data =
      copy?.keyboard?.kind === "inline" ? copy.keyboard.rows.flat().map((b) => b.data) : [];
    expect(data).toContain(`lc:x:${CONV}`);
  });

  it("تعذُّرُ الإيصالِ ⇒ نجاحٌ غيرُ مُسلَّمٍ ويُعلَّمُ فاشلاً", async () => {
    const h = harness({ userDelivery: false });
    const result = await h.console.sendFromPanel(STAFF, USER, "مرحباً");
    expect(result).toEqual({ ok: true, delivered: false, userName: "عميل سالم" });
    expect(h.state.delivery.m1).toBe("failed");
  });

  it("غيرُ الموظّفِ أو نصٌّ فارغٌ ⇒ رفضٌ بلا إرسالٍ لأحد", async () => {
    const h = harness();
    expect(await h.console.sendFromPanel("9999", USER, "مرحباً")).toEqual({
      ok: false,
      error: "ACTOR_NOT_AUTHORIZED",
    });
    const empty = await h.console.sendFromPanel(STAFF, USER, "   ");
    expect(empty.ok).toBe(false);
    expect(h.sent.filter((s) => s.to === "user")).toHaveLength(0);
  });
});
