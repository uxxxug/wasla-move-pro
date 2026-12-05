/**
 * الغرض: تتبّعُ حملاتِ الشركاءِ (`WR-47` · `ADR 0310`) — ترميزُ المصدرِ في `start` وفي عنوانِ اللوحةِ،
 *   وبقاؤه عبرَ تيليجرامَ، وحدثُ القمعِ من المتصفّحِ، و`bot_start` من الويبهوكِ، و`register_complete`
 *   من مسارِ التسجيلِ بعدَ النجاحِ وحدَه، وفصلُه عن كودِ المسوّقِ، والعدّاداتُ بلا هويّة،
 *   وإصلاحُ نفسِ الأصلِ في `partner.js` و`referral.js` وسياسةِ `connect-src`.
 * الحالة: اختبار فعلي — بلا شبكةٍ ولا قاعدة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { createPartnersWebhookRoutes } from "../../apps/gateway/src/routes/partners-webhook.ts";
import { createReferralRoutes, dailyVisitorHash } from "../../apps/gateway/src/routes/referral.ts";
import {
  partnersBotReply,
  partnersStartCampaignOf,
} from "../../packages/application/bots/partners-bot.ts";
import type { CityDirectory } from "../../packages/application/bots/types.ts";
import {
  clientCampaignEventOf,
  type PartnerCampaignEvent,
  partnerCampaignFromStartPayload,
  partnerCampaignKeyOf,
  partnerCampaignSourceOf,
  partnerPanelUrlWithCampaign,
  partnerStartPayload,
  riyadhDayOf,
} from "../../packages/application/referral/partner-campaign.ts";
import type { ReferralStore } from "../../packages/application/referral/ports.ts";
import {
  createMemoryPartnerCampaignStore,
  createRedisPartnerCampaignStore,
} from "../../packages/infrastructure/referral/partner-campaign-store.ts";
import { ok } from "../../packages/shared/result/index.ts";

const PANEL = "https://app.example.com/partner";
const SECRET = "partners_secret_0123456789_abcdefghijklmn";

function startUpdate(text: string, id = 1) {
  return {
    update_id: id,
    message: {
      message_id: 10,
      text,
      chat: { id: 777, type: "private" },
      from: { id: 777, is_bot: false, first_name: "م", language_code: "ar" },
    },
  };
}

function recorder() {
  const events: PartnerCampaignEvent[] = [];
  return {
    events,
    store: {
      record: async (event: PartnerCampaignEvent) => {
        events.push(event);
        return true;
      },
    },
  };
}

describe("WR-47 · ترميزُ مصدرِ الحملة", () => {
  it("يقرأُ utm_source والترميزَ القصيرَ، وما لا يُعرَفُ `other`", () => {
    expect(partnerCampaignSourceOf("Instagram")).toBe("instagram");
    expect(partnerCampaignSourceOf("fb")).toBe("facebook");
    expect(partnerCampaignSourceOf("tiktok")).toBe("tiktok");
    expect(partnerCampaignSourceOf("snap")).toBe("other");
    expect(partnerCampaignSourceOf("")).toBeNull();
    expect(partnerCampaignSourceOf(5)).toBeNull();
  });

  it("مفتاحُ الحملةِ نمطٌ مغلقٌ", () => {
    expect(partnerCampaignKeyOf("WR47_Launch")).toBe("wr47_launch");
    expect(partnerCampaignKeyOf("a b")).toBeNull();
    expect(partnerCampaignKeyOf("x".repeat(25))).toBeNull();
  });

  it("معاملُ start ذهاباً وإياباً، والعامُّ `partner` بلا مصدر", () => {
    const ref = { source: "instagram", campaign: "wr47_launch" } as const;
    expect(partnerStartPayload(ref)).toBe("partner-ig-wr47_launch");
    expect(partnerStartPayload(null)).toBe("partner");
    expect(partnerCampaignFromStartPayload("partner-ig-wr47_launch")).toEqual(ref);
    expect(partnerCampaignFromStartPayload("partner-tt")).toEqual({
      source: "tiktok",
      campaign: null,
    });
    expect(partnerCampaignFromStartPayload("partner")).toBeNull();
    expect(partnerCampaignFromStartPayload("partner-zz")).toBeNull();
    // كودُ إحالةِ WR-45 ليسَ مصدرَ حملة — لا يلتقيان.
    expect(partnerCampaignFromStartPayload("ref_ABCDE12")).toBeNull();
    expect(partnerStartPayload(ref).length).toBeLessThanOrEqual(64);
  });

  it("عنوانُ اللوحةِ يحملُ المصدرَ ولا يغيّرُ العامَّ", () => {
    expect(
      partnerPanelUrlWithCampaign(PANEL, { source: "facebook", campaign: "wr47_launch" }),
    ).toBe(`${PANEL}?src=fb&cmp=wr47_launch`);
    expect(partnerPanelUrlWithCampaign(PANEL, null)).toBe(PANEL);
    expect(partnerPanelUrlWithCampaign(null, { source: "tiktok", campaign: null })).toBeNull();
  });

  it("حدثُ المتصفّحِ: مراحلُ المتصفّحِ وحدَها", () => {
    expect(
      clientCampaignEventOf({ stage: "landing_visit", src: "ig", cmp: "wr47_launch" }, "ab"),
    ).toEqual({
      source: "instagram",
      campaign: "wr47_launch",
      stage: "landing_visit",
      visitorHash: "ab",
    });
    expect(clientCampaignEventOf({ stage: "register_complete", src: "ig" }, null)).toBeNull();
    expect(clientCampaignEventOf({ stage: "bot_start", src: "ig" }, null)).toBeNull();
    expect(clientCampaignEventOf({ stage: "landing_visit" }, null)).toBeNull();
    expect(clientCampaignEventOf([], null)).toBeNull();
  });

  it("البصمةُ اليوميّةُ تتبدّلُ بتبدّلِ يومِ الرياضِ", () => {
    const a = dailyVisitorHash("k", new Date("2026-11-10T10:00:00Z"), "1.2.3.4", "UA");
    // 21:30Z = 00:30 بتوقيتِ الرياضِ في اليومِ التالي.
    const b = dailyVisitorHash("k", new Date("2026-11-10T21:30:00Z"), "1.2.3.4", "UA");
    expect(a).toMatch(/^[a-f0-9]{32}$/);
    expect(a).not.toBe(b);
    expect(riyadhDayOf(new Date("2026-11-10T21:30:00Z"))).toBe("2026-11-11");
    expect(dailyVisitorHash("k", new Date("2026-11-10T09:00:00Z"), "1.2.3.4", "UA")).toBe(a);
  });
});

describe("WR-47 · البوتُ يمرّرُ المصدرَ إلى اللوحة", () => {
  it("/start partner-ig-wr47_launch ← زرُّ اللوحةِ بالمصدر", () => {
    const reply = partnersBotReply(startUpdate("/start partner-ig-wr47_launch"), {
      panelUrl: PANEL,
    });
    expect(reply?.campaign).toEqual({ source: "instagram", campaign: "wr47_launch" });
    expect(reply?.replyMarkup?.inline_keyboard[0]?.[0]?.web_app.url).toBe(
      `${PANEL}?src=ig&cmp=wr47_launch`,
    );
  });

  it("/start partner والأوامرُ الأخرى بلا مصدرٍ ولا تغييرٍ للعنوان", () => {
    const plain = partnersBotReply(startUpdate("/start partner"), { panelUrl: PANEL });
    expect(plain?.campaign).toBeNull();
    expect(plain?.replyMarkup?.inline_keyboard[0]?.[0]?.web_app.url).toBe(PANEL);
    expect(partnersStartCampaignOf("/help partner-ig")).toBeNull();
    expect(partnersStartCampaignOf("/start@OVVVOG_BOT partner-tt")).toEqual({
      source: "tiktok",
      campaign: null,
    });
  });

  it("الويبهوكُ يسجّلُ bot_start بلا معرّفِ تيليجرامَ ويردُّ بزرِّ المصدر", async () => {
    const rec = recorder();
    const app = createPartnersWebhookRoutes({
      webhookSecret: SECRET,
      panelUrl: PANEL,
      campaigns: rec.store,
    });
    const res = await app.request("/webhook/telegram/partners/hook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
      body: JSON.stringify(startUpdate("/start partner-fb-wr47_launch", 91)),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      reply_markup: { inline_keyboard: { web_app: { url: string } }[][] };
    };
    expect(body.reply_markup.inline_keyboard[0]?.[0]?.web_app.url).toBe(
      `${PANEL}?src=fb&cmp=wr47_launch`,
    );
    expect(rec.events).toEqual([
      { source: "facebook", campaign: "wr47_launch", stage: "bot_start", visitorHash: null },
    ]);
  });

  it("/start بلا مصدرٍ لا يكتبُ حدثاً", async () => {
    const rec = recorder();
    const app = createPartnersWebhookRoutes({
      webhookSecret: SECRET,
      panelUrl: PANEL,
      campaigns: rec.store,
    });
    await app.request("/webhook/telegram/partners/hook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
      body: JSON.stringify(startUpdate("/start partner", 92)),
    });
    expect(rec.events).toEqual([]);
  });
});

const NO_CITIES: CityDirectory = { listActive: async () => ok([]) } as unknown as CityDirectory;

function referralApp(campaign: ReturnType<typeof recorder> | null, registerCreated = true) {
  const referrals = {
    registerIndependentMarketer: async () => ok({ created: registerCreated, code: "PABCD1" }),
  } as unknown as ReferralStore;
  return createReferralRoutes({
    referrals,
    cities: NO_CITIES,
    panel: {
      sessions: {
        read: async () => ok({ telegramUserId: "777" }),
      } as never,
      referrals,
      links: async () => ({}) as never,
      now: () => new Date("2026-11-10T10:00:00Z"),
    },
    ...(campaign === null
      ? {}
      : {
          campaign: {
            store: campaign.store,
            hashKey: "k",
            now: () => new Date("2026-11-10T10:00:00Z"),
          },
        }),
  });
}

describe("WR-47 · مسارُ حدثِ القمعِ وإكمالُ التسجيل", () => {
  it("يسجّلُ زيارةَ الهبوطِ ببصمةٍ يوميّةٍ لا بعنوانٍ", async () => {
    const rec = recorder();
    const res = await referralApp(rec).request("/v1/partner/campaign-event", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "9.9.9.9",
        "user-agent": "UA",
      },
      body: JSON.stringify({ stage: "landing_visit", src: "tt", cmp: "wr47_launch" }),
    });
    expect(res.status).toBe(201);
    expect(rec.events[0]?.source).toBe("tiktok");
    expect(rec.events[0]?.visitorHash).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(rec.events)).not.toContain("9.9.9.9");
  });

  it("يرفضُ مرحلةً خادميّةً من المتصفّح", async () => {
    const rec = recorder();
    const res = await referralApp(rec).request("/v1/partner/campaign-event", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: "register_complete", src: "ig" }),
    });
    expect(res.status).toBe(400);
    expect(rec.events).toEqual([]);
  });

  it("بلا مخزنٍ يُجيبُ 202 ولا يُسقِطُ الصفحة", async () => {
    const res = await referralApp(null).request("/v1/partner/campaign-event", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: "panel_open", src: "ig" }),
    });
    expect(res.status).toBe(202);
  });

  it("register_complete خادميٌّ بعدَ نجاحِ التسجيلِ الجديدِ وحدَه", async () => {
    const body = JSON.stringify({
      fullName: "شريك تجريبي",
      cityId: "c1",
      termsAccepted: true,
      src: "ig",
      cmp: "wr47_launch",
    });
    const headers = { "content-type": "application/json", authorization: "Bearer t" };
    const rec = recorder();
    const res = await referralApp(rec).request("/v1/partner/register", {
      method: "POST",
      headers,
      body,
    });
    expect(res.status).toBe(201);
    expect(rec.events).toEqual([
      {
        source: "instagram",
        campaign: "wr47_launch",
        stage: "register_complete",
        visitorHash: null,
      },
    ]);
    const again = recorder();
    await referralApp(again, false).request("/v1/partner/register", {
      method: "POST",
      headers,
      body,
    });
    expect(again.events).toEqual([]);
  });
});

describe("WR-47 · العدّاداتُ بلا هويّة", () => {
  it("الذاكرةُ: مجموعٌ وزوّارٌ فريدون", async () => {
    const store = createMemoryPartnerCampaignStore();
    await store.record({
      source: "instagram",
      campaign: "c",
      stage: "landing_visit",
      visitorHash: "a",
    });
    await store.record({
      source: "instagram",
      campaign: "c",
      stage: "landing_visit",
      visitorHash: "a",
    });
    await store.record({
      source: "instagram",
      campaign: "c",
      stage: "landing_visit",
      visitorHash: "b",
    });
    expect(await store.funnel()).toEqual([
      {
        source: "instagram",
        campaign: "c",
        stage: "landing_visit",
        events: 3,
        uniqueVisitorDays: 2,
      },
    ]);
  });

  it("Redis: أوامرُ HINCRBY وPFADD بالبادئةِ المستقلّة", async () => {
    const calls: (string | number)[][] = [];
    const redis = {
      command: async (args: readonly (string | number)[]) => {
        calls.push([...args]);
        return ok(1);
      },
    };
    const store = createRedisPartnerCampaignStore(redis, () => new Date("2026-11-10T10:00:00Z"));
    expect(
      await store.record({
        source: "tiktok",
        campaign: null,
        stage: "panel_open",
        visitorHash: "ff",
      }),
    ).toBe(true);
    expect(calls).toEqual([
      ["HINCRBY", "waslah:pcamp:v1:totals", "tiktok|-|panel_open", 1],
      ["HINCRBY", "waslah:pcamp:v1:day:2026-11-10", "tiktok|-|panel_open", 1],
      ["PFADD", "waslah:pcamp:v1:u:tiktok|-|panel_open", "ff"],
    ]);
  });
});

describe("WR-47 · نفسُ الأصلِ في الصفحتين", () => {
  const partnerJs = readFileSync("deploy/casaos/start-media/partner.js", "utf8");
  const referralJs = readFileSync("deploy/casaos/start-media/referral.js", "utf8");
  const nginx = readFileSync("deploy/casaos/miniapp-nginx.conf", "utf8");

  it("لا أصلَ آخرَ للبوّابةِ في السكربتَين ولا في connect-src", () => {
    expect(partnerJs).toContain('var API_BASE = "";');
    expect(referralJs).toContain('var API_BASE = "";');
    expect(partnerJs).not.toContain("api.waslareev");
    expect(referralJs).not.toContain("api.waslareev");
    expect(nginx).not.toContain("connect-src https://api.waslareev.dpdns.org");
    expect(nginx.match(/connect-src 'self'/g)?.length).toBe(2);
  });

  it("partner.js يمرّرُ المصدرَ إلى البوتِ وإلى التسجيلِ ويعرضُ شروطَ التأهيل", () => {
    expect(partnerJs).toContain('"https://t.me/OVVVOG_BOT?start=" +');
    expect(partnerJs).toContain('"/v1/partner/campaign-event"');
    expect(partnerJs).toContain("src: campaign === null ? null : campaign.src");
    expect(partnerJs).toContain("إكمال 5 طلبات حقيقية ناجحة");
    expect(partnerJs).toContain("إكمال 3 طلبات حقيقية ناجحة");
  });

  it("لوحةُ الشريكِ تعرضُ ثلاثةَ روابطَ بلا تكرارٍ لبوتِ العميل", () => {
    const rows = partnerJs.match(/rows\.appendChild\(linkItem\(/g) ?? [];
    expect(rows.length).toBe(3);
    expect(partnerJs).toContain("links.customerDirect");
    expect(partnerJs).not.toContain('linkItem("رابطُ الميني‌آبِ للعملاء", links.miniappCustomer)');
  });
});

describe("شاشةُ «اربح معنا» في ميني‌آبِ السائقِ بلا رابطٍ مكرَّرٍ لبوتِ العميل", () => {
  it("toReferralPanel يعرضُ ثلاثةَ روابطَ ويُسقِطُ ?startapp= المكرَّر", async () => {
    const { toReferralPanel } = await import(
      "../../apps/miniapp/src/surfaces/driver/referrals/referrals-view.ts"
    );
    const breakdown = { total: 0, qualified: 0, inProgress: 0, noCompletedOrders: 0 };
    const model = toReferralPanel({
      ok: true,
      summary: {
        ok: true,
        code: "AB2KZ",
        marketerKind: "driver",
        visits: { total: 0, uniqueVisitors: 0, withoutRegistration: 0 },
        registrations: 0,
        drivers: breakdown,
        customers: breakdown,
        paidDrivers: 0,
        ledger: {
          pending: 0,
          underReview: 0,
          approved: 0,
          paid: 0,
          reversed: 0,
          rejected: 0,
          currency: "SAR",
        },
      },
      links: {
        unified: "https://app.waslareev.dpdns.org/start?ref=AB2KZ",
        customerDirect: "https://t.me/ODD_R_BOT?start=ref_AB2KZ",
        driverDirect: "https://t.me/ODD_D_BOT?start=ref_AB2KZ",
        miniappCustomer: "https://t.me/ODD_R_BOT?startapp=ref_AB2KZ",
      },
    });
    expect(model.links.map((l) => l.key)).toEqual(["unified", "customerDirect", "driverDirect"]);
    expect(model.links.some((l) => l.url.includes("startapp="))).toBe(false);
  });
});
