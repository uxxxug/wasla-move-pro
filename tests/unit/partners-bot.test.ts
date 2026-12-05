/**
 * الغرض: بوتُ «شركاء وصلة» المستقلُّ (`WR-46` · `ADR 0309`) — الأوامرُ الثلاثةُ ولغاتُها، وزرُّ
 *   `web_app` إلى `/partner`، وويبهوكُه بسرِّه المستقلِّ، وملفُّه عند تيليجرامَ، وإعدادُه، والتحقّقُ
 *   من `initData` برمزِه معَ بقاءِ رمزَي البوتَينِ، وحصرُ جلستِه في لوحةِ الشركاءِ.
 * الحالة: اختبار فعلي — بلا شبكةٍ ولا قاعدة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  grammyPartnersProfileApi,
  type PartnersProfileApi,
  registerPartnersBotProfile,
} from "../../apps/gateway/src/bots/partners/index.ts";
import { createPartnersWebhookRoutes } from "../../apps/gateway/src/routes/partners-webhook.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import {
  PARTNERS_BOT_DISPLAY_NAME,
  partnerPanelUrl,
  partnersBotReply,
  partnersCommandOf,
} from "../../packages/application/bots/partners-bot.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createTelegramInitDataVerifier } from "../../packages/infrastructure/identity/telegram-init-data.ts";
import { tryLoadConfig } from "../../packages/shared/config/index.ts";
import {
  buildInitData,
  FAKE_DRIVER_BOT_TOKEN,
  FAKE_RIDER_BOT_TOKEN,
  SAMPLE_USER,
} from "../support/telegram-init-data.ts";

const FAKE_PARTNERS_BOT_TOKEN = "333333:CC-fake-partners-token-for-tests-only";
const PARTNERS_SECRET = "partners_secret_0123456789_abcdefghijklmn";
const PANEL = "https://app.example.com/partner";
const SESSION_SECRET = "test-only-session-signing-secret-0123456789";
const NOW = new Date("2027-01-15T10:00:00.000Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);

const WELCOME_AR =
  "مرحبًا بك في شركاء وصلة!\nانضم إلى شبكة شركاء وصلة، واستقطب السائقين والعملاء، وشارك روابطك الخاصة، وتابع إنجازاتك ومكافآتك من لوحة واحدة.\nابدأ رحلتك التسويقية معنا.";

function message(text: string, extra: { lang?: string; chat?: string; id?: number } = {}) {
  return {
    update_id: extra.id ?? 1,
    message: {
      message_id: 10,
      text,
      chat: { id: 777, type: extra.chat ?? "private" },
      from: { id: 777, is_bot: false, first_name: "م", language_code: extra.lang ?? "ar" },
    },
  };
}

describe("WR-46 · منطقُ بوتِ الشركاءِ", () => {
  it("يقرأُ الأوامرَ الثلاثةَ بحمولةٍ وبلاحقةِ اسمِ البوت", () => {
    expect(partnersCommandOf("/start")).toBe("start");
    expect(partnersCommandOf("/start partner")).toBe("start");
    expect(partnersCommandOf("/partner@OVVVOG_BOT")).toBe("partner");
    expect(partnersCommandOf("/HELP")).toBe("help");
    expect(partnersCommandOf("/order")).toBe("other");
    expect(partnersCommandOf("مرحبا")).toBe("other");
    expect(partnersCommandOf(undefined)).toBeNull();
  });

  it("/start بالعربيّةِ ⇒ نصُّ الترحيبِ حرفيّاً + زرُّ «فتح لوحة الشركاء» web_app إلى /partner", () => {
    const reply = partnersBotReply(message("/start"), { panelUrl: PANEL });
    expect(reply?.text).toBe(WELCOME_AR);
    expect(reply?.replyMarkup?.inline_keyboard[0]?.[0]).toEqual({
      text: "فتح لوحة الشركاء",
      web_app: { url: PANEL },
    });
    expect(reply?.chatId).toBe("777");
  });

  it("الإنجليزيّةُ والأرديّةُ ولغةٌ غيرُ مدعومةٍ ⇒ العربيّة", () => {
    expect(
      partnersBotReply(message("/start", { lang: "en-GB" }), { panelUrl: PANEL })?.text,
    ).toContain("Welcome to WASLA Partners");
    expect(
      partnersBotReply(message("/start", { lang: "ur" }), { panelUrl: PANEL })?.text,
    ).toContain("وصلہ پارٹنرز");
    expect(partnersBotReply(message("/start", { lang: "fr" }), { panelUrl: PANEL })?.language).toBe(
      "ar",
    );
  });

  it("/help يشرحُ ويحملُ الزرَّ · /partner يعيدُ إرسالَ الزرِّ · النصُّ الحرُّ يُجابُ بالزرِّ", () => {
    for (const text of ["/help", "/partner", "أريد أن أسوّق"]) {
      const reply = partnersBotReply(message(text), { panelUrl: PANEL });
      expect(reply?.replyMarkup?.inline_keyboard[0]?.[0]?.web_app.url).toBe(PANEL);
    }
    expect(partnersBotReply(message("/help"), { panelUrl: PANEL })?.text).toContain("/partner");
  });

  it("لا ردَّ في القروباتِ ولا لبوتٍ ولا لتحديثٍ بلا رسالة", () => {
    expect(partnersBotReply(message("/start", { chat: "group" }), { panelUrl: PANEL })).toBeNull();
    expect(partnersBotReply({ update_id: 3, callback_query: {} }, { panelUrl: PANEL })).toBeNull();
    const fromBot = message("/start");
    (fromBot.message.from as { is_bot: boolean }).is_bot = true;
    expect(partnersBotReply(fromBot, { panelUrl: PANEL })).toBeNull();
  });

  it("عنوانُ اللوحةِ من أصلِ الميني‌آبِ https وحدَه", () => {
    expect(partnerPanelUrl("https://app.waslareev.dpdns.org/")).toBe(
      "https://app.waslareev.dpdns.org/partner",
    );
    expect(partnerPanelUrl("http://app.example.com/")).toBeNull();
    expect(partnerPanelUrl(null)).toBeNull();
  });
});

describe("WR-46 · ويبهوكُ بوتِ الشركاءِ المستقلُّ", () => {
  function hook(body: unknown, secret = PARTNERS_SECRET): Request {
    return new Request("http://localhost/webhook/telegram/partners/hook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify(body),
    });
  }

  it("سرٌّ خاطئٌ (ومنه سرُّ البوتَين) ⇒ 401 بلا ردّ", async () => {
    const app = createPartnersWebhookRoutes({ webhookSecret: PARTNERS_SECRET, panelUrl: PANEL });
    expect((await app.fetch(hook(message("/start"), "shared-bots-secret"))).status).toBe(401);
  });

  it("/start ⇒ 200 ونداءُ sendMessage في جسمِ الإقرارِ بزرِّ web_app", async () => {
    const app = createPartnersWebhookRoutes({ webhookSecret: PARTNERS_SECRET, panelUrl: PANEL });
    const res = await app.fetch(hook(message("/start")));
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.method).toBe("sendMessage");
    expect(json.chat_id).toBe("777");
    expect(json.text).toBe(WELCOME_AR);
    expect(JSON.stringify(json.reply_markup)).toContain(
      '"web_app":{"url":"https://app.example.com/partner"}',
    );
  });

  it("تكرارُ update_id ⇒ لا ردَّ ثانٍ", async () => {
    const app = createPartnersWebhookRoutes({ webhookSecret: PARTNERS_SECRET, panelUrl: PANEL });
    await app.fetch(hook(message("/start", { id: 42 })));
    const json = (await (await app.fetch(hook(message("/start", { id: 42 })))).json()) as Record<
      string,
      unknown
    >;
    expect(json.duplicate).toBe(true);
    expect(json.method).toBeUndefined();
  });

  it("مركَّبٌ في الخادمِ بجوارِ مسارِ البوتَينِ ولا يمسُّه: driver/rider كما هما", async () => {
    const handled: string[] = [];
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: {} },
      webhook: {
        webhookSecret: "bots-shared-secret",
        handler: {
          handle: async (bot) => {
            handled.push(bot);
            return true;
          },
        },
      },
      partnersWebhook: { webhookSecret: PARTNERS_SECRET, panelUrl: PANEL },
    });
    const partners = await app.fetch(hook(message("/partner", { id: 5 })));
    expect(((await partners.json()) as { method?: string }).method).toBe("sendMessage");
    for (const bot of ["driver", "rider"]) {
      const res = await app.fetch(
        new Request(`http://localhost/webhook/telegram/${bot}`, {
          method: "POST",
          headers: { "x-telegram-bot-api-secret-token": "bots-shared-secret" },
          body: JSON.stringify(message("/start", { id: 9 })),
        }),
      );
      expect(res.status).toBe(200);
    }
    expect(handled).toEqual(["driver", "rider"]);
    // سرُّ الشركاءِ لا يفتحُ مسارَ البوتَين.
    const cross = await app.fetch(
      new Request("http://localhost/webhook/telegram/driver", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": PARTNERS_SECRET },
        body: JSON.stringify(message("/start", { id: 10 })),
      }),
    );
    expect(cross.status).toBe(401);
  });

  it("بلا إعدادِ بوتِ الشركاءِ ⇒ لا مسارَ (404)", async () => {
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: {} },
      webhook: { webhookSecret: "bots-shared-secret", handler: { handle: async () => true } },
    });
    expect((await app.fetch(hook(message("/start")))).status).toBe(404);
  });
});

describe("WR-46 · ملفُّ البوتِ عند تيليجرامَ", () => {
  function fakeApi(current: Record<string, string>) {
    const calls: string[] = [];
    const api: PartnersProfileApi = {
      getName: async (l) => current[`name:${l}`] ?? "",
      setName: async (n, l) => {
        calls.push(`setName:${l}:${n}`);
        current[`name:${l}`] = n;
      },
      getDescription: async (l) => current[`d:${l}`] ?? "",
      setDescription: async (t, l) => {
        calls.push(`setDescription:${l}`);
        current[`d:${l}`] = t;
      },
      getShortDescription: async (l) => current[`s:${l}`] ?? "",
      setShortDescription: async (t, l) => {
        calls.push(`setShort:${l}`);
        current[`s:${l}`] = t;
      },
      setCommands: async (cmds, l) => {
        calls.push(`setCommands:${l}:${cmds.map((c) => c.command).join(",")}`);
      },
      setMenuButton: async (text, url) => {
        calls.push(`menu:${text}:${url}`);
      },
    };
    return { api, calls };
  }

  it("يضبطُ الاسمَ والأوامرَ الثلاثةَ بكلِّ لغةٍ وزرَّ القائمةِ web_app", async () => {
    const { api, calls } = fakeApi({});
    await registerPartnersBotProfile(api, PANEL);
    expect(calls).toContain(`setName:null:${PARTNERS_BOT_DISPLAY_NAME}`);
    for (const l of ["null", "ar", "en", "ur"]) {
      expect(calls).toContain(`setCommands:${l}:start,help,partner`);
    }
    expect(calls).toContain(`menu:لوحة الشركاء:${PANEL}`);
  });

  it("الإقلاعُ الثاني لا يعيدُ كتابةَ الاسمِ والوصفِ (حدُّ تيليجرامَ)", async () => {
    const state: Record<string, string> = {};
    await registerPartnersBotProfile(fakeApi(state).api, PANEL);
    const second = fakeApi(state);
    await registerPartnersBotProfile(second.api, PANEL);
    expect(second.calls.filter((c) => c.startsWith("setName") || c.startsWith("setDesc"))).toEqual(
      [],
    );
  });

  it("المحوّلُ الحقيقيُّ يُبنى بلا نداءِ شبكةٍ عند الإنشاء", () => {
    expect(typeof grammyPartnersProfileApi(FAKE_PARTNERS_BOT_TOKEN).setMenuButton).toBe("function");
  });
});

describe("WR-46 · إعدادُ بوتِ الشركاءِ", () => {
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

  it("غيابُهما ⇒ لا بوتَ شركاءٍ والإقلاعُ سليم", () => {
    const r = tryLoadConfig(base);
    expect(r.ok && r.value.partnersBot).toBeNull();
  });

  it("حضورُهما ⇒ مُعَدٌّ · أحدُهما وحدَه ⇒ فشلُ إقلاعٍ", () => {
    const r = tryLoadConfig({
      ...base,
      PARTNERS_BOT_TOKEN: FAKE_PARTNERS_BOT_TOKEN,
      PARTNERS_WEBHOOK_SECRET: PARTNERS_SECRET,
    });
    expect(r.ok && r.value.partnersBot?.webhookSecret).toBe(PARTNERS_SECRET);
    expect(tryLoadConfig({ ...base, PARTNERS_BOT_TOKEN: FAKE_PARTNERS_BOT_TOKEN }).ok).toBe(false);
    expect(tryLoadConfig({ ...base, PARTNERS_WEBHOOK_SECRET: PARTNERS_SECRET }).ok).toBe(false);
  });

  it("سرٌّ مطابقٌ لسرِّ البوتَينِ أو رمزٌ مطابقٌ لأحدِهما ⇒ مرفوض", () => {
    expect(
      tryLoadConfig({
        ...base,
        PARTNERS_BOT_TOKEN: FAKE_PARTNERS_BOT_TOKEN,
        PARTNERS_WEBHOOK_SECRET: base.TELEGRAM_WEBHOOK_SECRET,
      }).ok,
    ).toBe(false);
    expect(
      tryLoadConfig({
        ...base,
        PARTNERS_BOT_TOKEN: base.DRIVER_BOT_TOKEN,
        PARTNERS_WEBHOOK_SECRET: PARTNERS_SECRET,
      }).ok,
    ).toBe(false);
  });
});

describe("WR-46 · initData بثلاثةِ رموزٍ وحصرُ جلسةِ الشركاء", () => {
  const verifier = createTelegramInitDataVerifier({
    bots: [
      { name: "driver", token: FAKE_DRIVER_BOT_TOKEN },
      { name: "rider", token: FAKE_RIDER_BOT_TOKEN },
      { name: "partners", token: FAKE_PARTNERS_BOT_TOKEN },
    ],
  });
  const signed = (botToken: string) =>
    buildInitData({ botToken, authDateSeconds: NOW_SECONDS - 10, user: SAMPLE_USER });

  it("كلُّ بوتٍ يُوسَمُ بمصدرِه — والبوتانِ القائمانِ يعملانِ كما هما", () => {
    for (const [token, name] of [
      [FAKE_DRIVER_BOT_TOKEN, "driver"],
      [FAKE_RIDER_BOT_TOKEN, "rider"],
      [FAKE_PARTNERS_BOT_TOKEN, "partners"],
    ] as const) {
      const r = verifier.verify(signed(token), NOW_SECONDS);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.value.bot).toBe(name);
        expect(r.value.telegramUserId).toBe(String(SAMPLE_USER.id));
      }
    }
  });

  it("غيرُ الموقَّعِ أو الموقَّعُ برمزٍ غريبٍ ⇒ مرفوضٌ", () => {
    expect(verifier.verify(signed("999:unknown-bot-token"), NOW_SECONDS).ok).toBe(false);
    expect(
      verifier.verify(
        `auth_date=${NOW_SECONDS}&user=${encodeURIComponent('{"id":1}')}`,
        NOW_SECONDS,
      ).ok,
    ).toBe(false);
    expect(verifier.verify("", NOW_SECONDS).ok).toBe(false);
  });

  it("جلسةُ الشركاءِ مرفوضةٌ في القارئِ العامِّ (WRONG_AUDIENCE) ومقبولةٌ في قارئِ اللوحة", () => {
    const issuer = createMiniAppSessionIssuer({ secret: SESSION_SECRET });
    const partners = verifier.verify(signed(FAKE_PARTNERS_BOT_TOKEN), NOW_SECONDS);
    const driver = verifier.verify(signed(FAKE_DRIVER_BOT_TOKEN), NOW_SECONDS);
    if (!partners.ok || !driver.ok) throw new Error("توقّعنا تحقّقاً");
    const pToken = issuer.issue(partners.value, NOW.getTime());
    const dToken = issuer.issue(driver.value, NOW.getTime());
    if (!pToken.ok || !dToken.ok) throw new Error("توقّعنا جلسة");
    const general = createMiniAppSessionReader(SESSION_SECRET);
    const panel = createMiniAppSessionReader(SESSION_SECRET, { allowPartners: true });
    const rejected = general.readSync(pToken.value.accessToken, NOW.getTime());
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.reason).toBe("WRONG_AUDIENCE");
    const accepted = panel.readSync(pToken.value.accessToken, NOW.getTime());
    expect(accepted.ok && accepted.value.bot).toBe("partners");
    // جلساتُ البوتَينِ كما هي في القارئَين.
    expect(general.readSync(dToken.value.accessToken, NOW.getTime()).ok).toBe(true);
    expect(panel.readSync(dToken.value.accessToken, NOW.getTime()).ok).toBe(true);
  });
});
