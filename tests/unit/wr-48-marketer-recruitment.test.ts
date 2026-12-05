/**
 * الغرض: `WR-48` — طبقاتُ استقطابِ المسوّقينَ فوقَ القاعدة: رابطُ `partner_<CODE>` (صيغتُه
 *   وحدُّ Telegram وفصلُه عن رابطَي السائقينَ والعملاءِ وحملاتِ `partner-<src>`)، وبوتُ الشركاءِ
 *   (ترحيبُ المدعوِّ وتمريرُ `?inv=` وتسجيلُ الزيارةِ بهويّةِ المُرسِلِ الموثَّقةِ)، ومسارُ
 *   `/v1/referral/panel/recruits`، والمسارُ الاحتياطيُّ في التسجيل، وصفحةُ الإدارة، ومُرمِّزُ QR.
 * الحالة: اختبار فعلي — بلا شبكةٍ ولا قاعدة (منطقُ العدِّ والمكافأةِ في
 *   `tests/integration/wr-48-marketer-recruitment.test.ts` على PostgreSQL حقيقيّ).
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderReferralsPage } from "../../apps/admin-dashboard/src/pages/referrals.ts";
import { createPartnersWebhookRoutes } from "../../apps/gateway/src/routes/partners-webhook.ts";
import { createServer } from "../../apps/gateway/src/server.ts";
import {
  partnerPanelUrlWithInvite,
  partnersBotReply,
  partnersStartCampaignOf,
  partnersStartInviteOf,
} from "../../packages/application/bots/partners-bot.ts";
import type { RecruitmentPanel, ReferralStore } from "../../packages/application/referral/ports.ts";
import {
  MARKETER_RECRUIT_PAYLOAD_PREFIX,
  marketerRecruitCodeFromPayload,
  marketerRecruitCodeFromStartText,
  marketerRecruitLink,
  referralCodeFromPayload,
  referralLinksFor,
  TELEGRAM_START_PAYLOAD_MAX,
} from "../../packages/application/referral/referral-links.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { translate } from "../../packages/shared/i18n/index.ts";
import { ok } from "../../packages/shared/result/index.ts";

const SESSION_SECRET = "test-only-wr48-session-secret-0123456789";
const NOW = new Date("2027-03-01T09:05:00.000Z");
const TELEGRAM_ID = "5550048";
const PARTNERS_SECRET = "partners_secret_0123456789_abcdefghijklmn";
const PANEL = "https://app.example.com/partner";

const FULL_ENV: Record<string, string> = {
  SUPABASE_URL: "https://example.supabase.co",
  DATABASE_URL: "postgres://user:pass@localhost:5432/postgres",
  SUPABASE_SERVICE_ROLE_KEY: "x",
  UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "x",
  DRIVER_BOT_TOKEN: "x",
  RIDER_BOT_TOKEN: "x",
  TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret-value",
  BOOTSTRAP_ADMIN_TELEGRAM_ID: "900000",
};

function tokenFor(telegramUserId: string = TELEGRAM_ID): string {
  const issued = createMiniAppSessionIssuer({ secret: SESSION_SECRET }).issue(
    { telegramUserId, bot: "rider", authDateSeconds: Math.floor(NOW.getTime() / 1000) },
    NOW.getTime(),
  );
  if (!issued.ok) throw new Error("إصدار فاشل");
  return issued.value.accessToken;
}

const LINK_DEPS = {
  landingBaseUrl: "https://app.waslareev.dpdns.org",
  riderBotUsername: "ODD_R_BOT",
  driverBotUsername: "ODD_D_BOT",
  partnersBotUsername: "OVVVOG_BOT",
};

const PANEL_VIEW: RecruitmentPanel = {
  code: "ANG234",
  required: 10,
  reward: 100,
  opened: 7,
  stats: { registered: 3, approved: 3, started: 2, zeroQualified: 1, inProgress: 1, completed: 1 },
  rewards: { dueCount: 1, dueAmount: 100, paidCount: 0, paidAmount: 0, currency: "SAR" },
  items: [
    {
      displayName: "سالم",
      partnerCode: "PXY7K9",
      qualifiedDrivers: 6,
      qualifiedCustomers: 4,
      qualifiedTotal: 10,
      required: 10,
      progress: "completed",
      recruitActive: true,
      rewardStatus: "pending",
      joinedAt: "2027-02-01T00:00:00.000Z",
    },
  ],
};

function fakeStore(overrides: Partial<ReferralStore> = {}): {
  store: ReferralStore;
  starts: unknown[];
  order: string[];
} {
  const starts: unknown[] = [];
  const order: string[] = [];
  const store = {
    recordRecruitStart: async (input: unknown) => {
      starts.push(input);
      order.push("start");
      return ok({ deduplicated: false, self: false, alreadyMarketer: false });
    },
    marketerRecruitment: async () => ok(PANEL_VIEW),
    registerIndependentMarketer: async () => {
      order.push("register");
      return ok({
        ok: true as const,
        created: true,
        marketerId: "m2",
        code: "XYZ98",
        recruited: true,
      });
    },
    ...overrides,
  } as unknown as ReferralStore;
  return { store, starts, order };
}

async function call(
  app: ReturnType<typeof createServer>,
  method: "GET" | "POST",
  path: string,
  init?: { readonly body?: unknown; readonly headers?: Record<string, string> },
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
  return { status: response.status, json: JSON.parse(await response.text()) };
}

function serverWith(store: ReferralStore) {
  return createServer({
    health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
    webhook: { webhookSecret: "x", handler: { handle: async () => true } },
    referral: {
      referrals: store,
      cities: { listActive: async () => ok([]) },
      panel: {
        sessions: createMiniAppSessionReader(SESSION_SECRET),
        referrals: store,
        links: async () => LINK_DEPS,
        now: () => NOW,
      },
    },
  });
}

// ---------------------------------------------------------------------------
// الرابطُ وحمولتُه
// ---------------------------------------------------------------------------

describe("WR-48 · رابطُ استقطابِ المسوّقين", () => {
  it("الصيغةُ المعتمدة: https://t.me/OVVVOG_BOT?start=partner_<CODE>", () => {
    expect(marketerRecruitLink("ang234", "OVVVOG_BOT")).toBe(
      "https://t.me/OVVVOG_BOT?start=partner_ANG234",
    );
    expect(marketerRecruitLink("ANG234", "@OVVVOG_BOT")).toBe(
      "https://t.me/OVVVOG_BOT?start=partner_ANG234",
    );
  });

  it("ثلاثةُ روابطَ منفصلة — رابطا السائقينَ والعملاءِ كما هما، والثالثُ للمسوّقين", () => {
    const links = referralLinksFor("ANG234", LINK_DEPS);
    expect(links.driverDirect).toBe("https://t.me/ODD_D_BOT?start=ref_ANG234");
    expect(links.customerDirect).toBe("https://t.me/ODD_R_BOT?start=ref_ANG234");
    expect(links.marketerRecruit).toBe("https://t.me/OVVVOG_BOT?start=partner_ANG234");
    // بلا بوتِ شركاءٍ مُعَدٍّ: لا رابطَ استقطابٍ (لا رابطٌ مكسورٌ يُنسخ)، والباقي كما هو.
    const { partnersBotUsername: _omit, ...withoutPartners } = LINK_DEPS;
    expect(referralLinksFor("ANG234", withoutPartners).marketerRecruit).toBeUndefined();
  });

  it("الحمولةُ ضمنَ قيدِ Telegram (A-Z a-z 0-9 _ - · ≤ 64) ولا تحملُ إلا الكودَ العامّ", () => {
    for (const code of ["ABCDE", "ZZZZZZZZZZ", "PXY7K9"]) {
      const payload = `${MARKETER_RECRUIT_PAYLOAD_PREFIX}${code}`;
      expect(payload.length).toBeLessThanOrEqual(TELEGRAM_START_PAYLOAD_MAX);
      expect(/^[A-Za-z0-9_-]+$/.test(payload)).toBe(true);
      expect(marketerRecruitCodeFromPayload(payload)).toBe(code);
    }
  });

  it("يرفضُ ما ليسَ دعوةً: حملاتُ partner-<src> ورابطُ ref_ وكودٌ بمحارفَ ملتبسةٍ وطولٌ زائد", () => {
    expect(marketerRecruitCodeFromPayload("partner-ig-wr47_launch")).toBeNull();
    expect(marketerRecruitCodeFromPayload("partner")).toBeNull();
    expect(marketerRecruitCodeFromPayload("ref_ANG234")).toBeNull();
    expect(marketerRecruitCodeFromPayload("partner_ANG001")).toBeNull(); // 0 و1 خارجَ الأبجديّة
    expect(marketerRecruitCodeFromPayload("partner_AB")).toBeNull();
    expect(marketerRecruitCodeFromPayload(`partner_${"A".repeat(70)}`)).toBeNull();
    expect(marketerRecruitCodeFromPayload("partner_ANG234';drop")).toBeNull();
    // والعكسُ: حمولةُ الدعوةِ لا تُقرأُ إحالةَ مستخدمٍ ولا حملة.
    expect(referralCodeFromPayload("partner_ANG234")).toBeNull();
    expect(partnersStartCampaignOf("/start partner_ANG234")).toBeNull();
  });

  it("يقرأُ الكودَ من نصِّ /start الكاملِ بلاحقةِ اسمِ البوت", () => {
    expect(marketerRecruitCodeFromStartText("/start partner_ang234")).toBe("ANG234");
    expect(partnersStartInviteOf("/start@OVVVOG_BOT partner_ANG234")).toBe("ANG234");
    expect(partnersStartInviteOf("/help partner_ANG234")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// بوتُ الشركاء
// ---------------------------------------------------------------------------

function message(text: string, extra: { lang?: string; id?: number; from?: unknown } = {}) {
  return {
    update_id: extra.id ?? 1,
    message: {
      message_id: 10,
      text,
      chat: { id: 777, type: "private" },
      from: extra.from ?? {
        id: 777,
        is_bot: false,
        first_name: "م",
        language_code: extra.lang ?? "ar",
      },
    },
  };
}

describe("WR-48 · بوتُ الشركاءِ ودعوةُ المسوّق", () => {
  it("/start partner_CODE ⇒ ترحيبُ المدعوِّ بلغتِه، وزرُّ اللوحةِ يحملُ ?inv=CODE", () => {
    for (const lang of ["ar", "en", "ur"]) {
      const reply = partnersBotReply(message("/start partner_ANG234", { lang }), {
        panelUrl: PANEL,
      });
      expect(reply?.inviteCode).toBe("ANG234");
      expect(reply?.fromId).toBe("777");
      expect(reply?.text).toBe(translate(reply?.language ?? lang, "partners.welcome_invited"));
      expect(reply?.text).not.toBe(translate(reply?.language ?? lang, "partners.welcome"));
      expect(JSON.stringify(reply?.replyMarkup)).toContain(`${PANEL}?inv=ANG234`);
    }
  });

  it("/start العاديُّ وحملاتُ WR-47 لا تتغيّر — بلا دعوةٍ ولا ?inv", () => {
    const plain = partnersBotReply(message("/start"), { panelUrl: PANEL });
    expect(plain?.inviteCode).toBeNull();
    expect(plain?.text).toBe(translate("ar", "partners.welcome"));
    expect(JSON.stringify(plain?.replyMarkup)).not.toContain("inv=");
    const campaign = partnersBotReply(message("/start partner-ig-wr47_launch"), {
      panelUrl: PANEL,
    });
    expect(campaign?.inviteCode).toBeNull();
    expect(campaign?.campaign?.source).toBe("instagram");
  });

  it("partnerPanelUrlWithInvite يحفظُ معاملاتِ الحملة", () => {
    expect(partnerPanelUrlWithInvite(`${PANEL}?src=ig`, "ANG234")).toBe(
      `${PANEL}?src=ig&inv=ANG234`,
    );
    expect(partnerPanelUrlWithInvite(null, "ANG234")).toBeNull();
    expect(partnerPanelUrlWithInvite(PANEL, null)).toBe(PANEL);
  });

  it("معرّفُ مُرسِلٍ مشوَّهٌ لا يُقبَلُ هويّةً", () => {
    const reply = partnersBotReply(
      message("/start partner_ANG234", { from: { id: "12; drop", is_bot: false } }),
      { panelUrl: PANEL },
    );
    expect(reply?.fromId).toBeNull();
  });

  function hook(body: unknown, secret = PARTNERS_SECRET): Request {
    return new Request("http://localhost/webhook/telegram/partners/hook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify(body),
    });
  }

  it("الويبهوكُ يسجّلُ الزيارةَ بهويّةِ المُرسِلِ (from.id) مرّةً لكلِّ تحديث، ولا يسجّلُ بلا دعوة", async () => {
    const { store, starts } = fakeStore();
    const logs: Record<string, unknown>[] = [];
    const app = createPartnersWebhookRoutes({
      webhookSecret: PARTNERS_SECRET,
      panelUrl: PANEL,
      referrals: store,
      log: (_m, meta) => logs.push(meta),
    });
    const res = await app.fetch(hook(message("/start partner_ANG234", { id: 5 })));
    expect(res.status).toBe(200);
    expect(starts).toEqual([{ telegramId: "777", code: "ANG234", campaignKey: null }]);
    // تكرارُ /start بنفسِ update_id لا يُكتبُ ثانيةً (والقاعدةُ تُكرِّرُ الحمايةَ بنافذةِ 24 ساعة).
    await app.fetch(hook(message("/start partner_ANG234", { id: 5 })));
    expect(starts.length).toBe(1);
    await app.fetch(hook(message("/start", { id: 6 })));
    expect(starts.length).toBe(1);
    // السجلُّ بلا معرّفٍ خامٍ ولا كود.
    expect(JSON.stringify(logs)).not.toContain('777"');
    expect(logs.some((meta) => meta.invite === "recorded")).toBe(true);
  });

  it("سرٌّ خاطئٌ (تحديثٌ مزوَّرٌ يدّعي هويّةً) ⇒ 401 ولا زيارةَ تُكتب", async () => {
    const { store, starts } = fakeStore();
    const app = createPartnersWebhookRoutes({
      webhookSecret: PARTNERS_SECRET,
      panelUrl: PANEL,
      referrals: store,
    });
    const res = await app.fetch(hook(message("/start partner_ANG234"), "forged-secret"));
    expect(res.status).toBe(401);
    expect(starts.length).toBe(0);
  });

  it("فشلُ تسجيلِ الزيارةِ لا يُسقطُ الردّ", async () => {
    const { store } = fakeStore({
      recordRecruitStart: async () => ({ ok: false as const, error: "STORE_ERROR" as const }),
    });
    const app = createPartnersWebhookRoutes({
      webhookSecret: PARTNERS_SECRET,
      panelUrl: PANEL,
      referrals: store,
    });
    const res = await app.fetch(hook(message("/start partner_ANG234")));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).method).toBe("sendMessage");
  });
});

// ---------------------------------------------------------------------------
// لوحةُ الشريكِ — قسمُ «استقطب مسوّقين واربح» والتسجيلُ الاحتياطيّ
// ---------------------------------------------------------------------------

describe("WR-48 · مساراتُ لوحةِ الشريك", () => {
  it("/v1/referral/panel/recruits بلا جلسةٍ ⇒ 401، وبجلسةٍ ⇒ الرابطُ والعدّاداتُ منَ الخادم", async () => {
    const { store } = fakeStore();
    const app = serverWith(store);
    const anonymous = await call(app, "GET", "/v1/referral/panel/recruits");
    expect(anonymous.status).toBe(401);
    const res = await call(app, "GET", "/v1/referral/panel/recruits", {
      headers: { authorization: `Bearer ${tokenFor()}` },
    });
    expect(res.status).toBe(200);
    expect(res.json.link).toBe("https://t.me/OVVVOG_BOT?start=partner_ANG234");
    expect(res.json.required).toBe(10);
    expect(res.json.reward).toBe(100);
    const items = res.json.items as Record<string, unknown>[];
    expect(items[0]?.displayName).toBe("سالم");
    // لا معرّفاتٍ داخليّةَ ولا هاتفَ ولا تيليجرام في الصفِّ.
    expect(Object.keys(items[0] ?? {}).sort()).toEqual(
      [
        "displayName",
        "joinedAt",
        "partnerCode",
        "progress",
        "qualifiedCustomers",
        "qualifiedDrivers",
        "qualifiedTotal",
        "recruitActive",
        "required",
        "rewardStatus",
      ].sort(),
    );
  });

  it("من لا سجلَّ تسويقيَّ له ⇒ NOT_A_MARKETER", async () => {
    const { store } = fakeStore({ marketerRecruitment: async () => ok(null) });
    const res = await call(serverWith(store), "GET", "/v1/referral/panel/recruits", {
      headers: { authorization: `Bearer ${tokenFor()}` },
    });
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("NOT_A_MARKETER");
  });

  it("التسجيلُ بـinviteCode يسجّلُ الزيارةَ بهويّةِ الجلسةِ قبلَ إنشاءِ السجلِّ (لا منَ الجسم)", async () => {
    const { store, starts, order } = fakeStore();
    const res = await call(serverWith(store), "POST", "/v1/partner/register", {
      headers: { authorization: `Bearer ${tokenFor("5550099")}` },
      body: {
        fullName: "مسوق جديد",
        cityId: "c1",
        termsAccepted: true,
        inviteCode: "ang234",
        telegramId: "1", // محاولةُ انتحالِ هويّةٍ منَ الجسمِ — تُتجاهَل
      },
    });
    expect(res.status).toBe(201);
    expect(res.json.recruited).toBe(true);
    expect(order).toEqual(["start", "register"]);
    expect(starts).toEqual([{ telegramId: "5550099", code: "ANG234", campaignKey: "panel" }]);
  });

  it("كودُ دعوةٍ باطلٌ لا يُسجَّلُ ولا يمنعُ التسجيل", async () => {
    const { store, starts } = fakeStore();
    const res = await call(serverWith(store), "POST", "/v1/partner/register", {
      headers: { authorization: `Bearer ${tokenFor("5550099")}` },
      body: { fullName: "مسوق جديد", cityId: "c1", termsAccepted: true, inviteCode: "<x>" },
    });
    expect(res.status).toBe(201);
    expect(starts.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// لوحةُ الإدارة — القسمُ داخلَ صفحةِ الإحالاتِ نفسِها
// ---------------------------------------------------------------------------

describe("WR-48 · صفحةُ الإحالاتِ في الإدارة", () => {
  const base = {
    cityOptions: [{ id: "c1", code: "jed", nameAr: "جدة" }],
    cityId: "c1",
    cityName: "جدة",
    marketers: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        code: "ANG234",
        kind: "independent" as const,
        fullName: "أحمد <b>",
        telegramId: "1",
        cityName: "جدة",
        status: "active",
        registrations: 1,
        qualified: 1,
        pendingAmount: 0,
        approvedAmount: 0,
        paidAmount: 0,
        createdAt: NOW,
      },
    ],
    ledger: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        marketerName: "أحمد",
        code: "ANG234",
        kind: "marketer_recruitment",
        reason: "recruitment_threshold",
        amount: 100,
        currency: "SAR",
        status: "under_review",
        eligibleAt: NOW,
        decidedBy: null,
        createdAt: NOW,
      },
    ],
    attributions: [],
    csrfToken: "csrf-token",
  };

  it("يعرضُ الإحصائيّاتِ والمرشِّحاتِ والعلاقاتِ والسجلَّ الإداريَّ، ويهربُ النصوص", () => {
    const html = renderReferralsPage({
      ...base,
      recruitments: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          recruiterId: "11111111-1111-4111-8111-111111111111",
          recruiterName: "أحمد <b>",
          recruiterCode: "ANG234",
          recruitId: "44444444-4444-4444-8444-444444444444",
          recruitName: "سالم",
          recruitCode: "PXY7K9",
          recruitStatus: "active",
          status: "active",
          source: "bot_partners",
          flags: ["SAME_PHONE_AS_RECRUITER", "SELF_SERVED_ORDERS"],
          qualifiedDrivers: 6,
          qualifiedCustomers: 4,
          qualifiedTotal: 10,
          required: 10,
          thresholdReachedAt: NOW,
          ledgerId: "22222222-2222-4222-8222-222222222222",
          rewardStatus: "under_review",
          rewardAmount: 100,
          rewardReason: "recruitment_threshold",
          attributedAt: NOW,
        },
      ],
      recruitStats: {
        total: 1,
        active: 1,
        zero: 0,
        inProgress: 0,
        completed: 1,
        rewardsTotal: 100,
        rewardsPending: 100,
        rewardsApproved: 0,
        rewardsPaid: 0,
      },
      recruitAudit: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          actor: "900000",
          action: "recruitment_bonus_held",
          entity: "commission_ledger",
          entityId: "22222222-2222-4222-8222-222222222222",
          reason: "SAME_PHONE",
          createdAt: NOW,
        },
      ],
      recruitFilters: {
        recruiter: "<script>",
        recruit: null,
        from: "2027-01-01",
        to: null,
        status: "completed",
      },
    });
    expect(html).toContain("استقطاب المسوّقين");
    expect(html).toContain("أكملوا العشرة");
    expect(html).toContain("استقطاب مسوّق (١٠٠)");
    expect(html).toContain("بوت الشركاء");
    expect(html).toContain("هاتفٌ مطابقٌ لصاحبِ الدعوة");
    expect(html).toContain("طلباتٌ دائريّةٌ بينَ الطرفَين");
    expect(html).toContain("تعليقُ مكافأةٍ للمراجعة");
    expect(html).toContain('action="/admin/referrals/recruitment/reassign"');
    expect(html).toContain(
      'action="/admin/referrals/marketers/11111111-1111-4111-8111-111111111111/status"',
    );
    expect(html).toContain('name="rc_status"');
    expect(html).toContain('value="completed" selected');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("أحمد <b>");
    expect(html).toContain('name="csrf" value="csrf-token"');
  });

  it("الصفحةُ بلا بياناتِ الاستقطابِ (صورةٌ قديمة) لا تنكسر", () => {
    const html = renderReferralsPage(base);
    expect(html).toContain("لا علاقات استقطاب مطابقة");
    expect(html).toContain("دفتر العمولات");
  });
});

// ---------------------------------------------------------------------------
// مُرمِّزُ QR المضمَّنُ في `partner.js` — بنيةٌ صحيحةٌ لرابطِ الدعوة
// ---------------------------------------------------------------------------

describe("WR-48 · رمزُ QR في لوحةِ الشريك", () => {
  const source = readFileSync("deploy/casaos/start-media/partner.js", "utf8");
  const start = source.indexOf("// QR-BEGIN");
  const end = source.indexOf("// QR-END");
  const qrEncode = new Function(`${source.slice(start, end)}; return qrEncode;`)() as (
    text: string,
  ) => boolean[][] | null;

  it("رابطُ الدعوةِ (44 بايتاً) ⇒ الإصدارُ 4 (33×33) بأنماطِ المحدِّدِ الثلاثةِ والتوقيت", () => {
    const mods = qrEncode("https://t.me/OVVVOG_BOT?start=partner_ANG234");
    expect(mods).not.toBeNull();
    const m = mods as boolean[][];
    expect(m.length).toBe(33);
    const finder = (x: number, y: number) =>
      [0, 1, 2, 3, 4, 5, 6].every((i) => m[y]?.[x + i] === true && m[y + 6]?.[x + i] === true);
    expect(finder(0, 0)).toBe(true);
    expect(finder(26, 0)).toBe(true);
    expect(finder(0, 26)).toBe(true);
    for (let i = 8; i < 25; i++) expect(m[6]?.[i]).toBe(i % 2 === 0);
    expect(m[25]?.[8]).toBe(true); // الوحدةُ الداكنةُ الثابتة
  });

  it("الإصدارُ يكبرُ بالطولِ، وما يتجاوزُ الإصدارَ 10 يُعادُ null لا رمزاً معطوباً", () => {
    expect(qrEncode("hi")?.length).toBe(21);
    expect(qrEncode("x".repeat(200))?.length).toBe(57);
    expect(qrEncode("x".repeat(400))).toBeNull();
  });
});
