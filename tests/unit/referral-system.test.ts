/**
 * الغرض: قياسُ منظومةِ الإحالاتِ في حدودِها الصافيةِ — تحليلُ حمولاتِ الروابطِ
 *   العميقةِ وبناءُ الروابطِ (خالصٌ)، ومساراتِ البوابةِ العامَّةِ والمصادَقَّةِ
 *   (زيارةُ الهبوطِ والتحقُّقُ من الكودِ ولوحةُ المسوّقِ) بسجلٍّ مزيَّفٍ،
 *   ولوحةُ المسوّقِ المستقلِّ معَ مسارِ التسجيلِ و«لسائقٌ سُجِّلَ قبلَ المنظومةِ».
 * الحالة: منفَّذٌ فعليّاً — منظومةُ الإحالاتِ (٢٠٢٦-١١-١٠).
 * ينتمي إلى: tests/unit
 * الحاكم: docs/adr/0007-layering.md
 *
 * الوحدةُ الوظيفيّةُ الكاملةُ (القاعدةُ والدوالُّ الذرّيّةُ والـ25 سيناريو) مقيسةٌ
 * في دليلِ الأدلّةِ `docs/evidence/referral/` على قاعدةِ اختبارٍ حقيقيّةٍ — هذا
 * الملفُّ يقيسُ ما لا تظهرُه تلك: ترجمةُ النتائجِ إلى رموزِ حالةٍ، ورفضُ المدخلاتِ
 * قبلَ الوصولِ إلى القاعدةِ، وسلوكُ «أفضلُ جهدٍ» في الخطّافاتِ.
 */

import { describe, expect, it } from "bun:test";
import { createServer } from "../../apps/gateway/src/server.ts";
import {
  bindReferralAfterRegistration,
  ensureDriverMarketerAfterRegistration,
} from "../../packages/application/referral/hooks.ts";
import type { ReferralStore } from "../../packages/application/referral/ports.ts";
import {
  isValidReferralCode,
  type ReferralLinkBuilderDeps,
  referralCodeFromPayload,
  referralCodeFromStartText,
  referralLinksFor,
} from "../../packages/application/referral/referral-links.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const SESSION_SECRET = "test-only-referral-session-secret-0123456789";
const NOW = new Date("2027-03-01T09:05:00.000Z");
const TELEGRAM_ID = "5550001";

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

async function call(
  app: ReturnType<typeof createServer>,
  method: "GET" | "POST" | "OPTIONS",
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
  const text = await response.text();
  return { status: response.status, json: JSON.parse(text) as Record<string, unknown> };
}

// ---------------------------------------------------------------------------
// تحليلُ الروابطِ العميقةِ — خالصٌ بلا شبكةٍ ولا قاعدةٍ
// ---------------------------------------------------------------------------

describe("تحليلُ حمولةِ الإحالةِ", () => {
  it("يقبلُ ref_ متبوعةً بكودٍ صالحٍ ويُكبِّرُهُ", () => {
    expect(referralCodeFromPayload("ref_ab2kz")).toBe("AB2KZ");
    expect(referralCodeFromPayload("  ref_AB2KZ  ")).toBe("AB2KZ");
  });

  it("يرفضُ ما ليسَ ref_ وما ليسَ وراءَها كوداً صالحاً", () => {
    expect(referralCodeFromPayload("AB2KZ")).toBeNull();
    expect(referralCodeFromPayload("ref_")).toBeNull();
    expect(referralCodeFromPayload("ref_AB")).toBeNull();
    expect(referralCodeFromPayload("ref_ABCDEFGHIJK")).toBeNull();
    // أبجديةٌ بلا ملتبسٍ: لا 0/O ولا 1/I
    expect(referralCodeFromPayload("ref_ABC1O")).toBeNull(); // 1 وO ليستا في الأبجديةِ
    expect(referralCodeFromPayload(null)).toBeNull();
  });

  it("يستخرجُ الكودَ من نصِّ /start الكاملِ", () => {
    expect(referralCodeFromStartText("/start ref_AB2KZ")).toBe("AB2KZ");
    expect(referralCodeFromStartText("/start")).toBeNull();
    expect(referralCodeFromStartText("/start ref_ab")).toBeNull(); // أقصرُ من حدِّ الخمسةِ
  });

  it("التحقُّقُ من الكودِ ينظّفُ ويُكبِّرُ ويرفضُ المحارفَ الملتبسةَ", () => {
    expect(isValidReferralCode(" ab2kz ")).toBe(true);
    expect(isValidReferralCode("abc")).toBe(false);
    expect(isValidReferralCode("ABCD0")).toBe(false);
    expect(isValidReferralCode("AB1KI")).toBe(false);
  });

  it("بناءُ الروابطِ الأربعةِ من الكودِ وأسماءِ البوتَينِ", () => {
    const deps: ReferralLinkBuilderDeps = {
      landingBaseUrl: "https://app.waslareev.dpdns.org/",
      riderBotUsername: "ODD_R_BOT",
      driverBotUsername: "ODD_D_BOT",
    };
    const links = referralLinksFor("ab2kz", deps);
    expect(links.unified).toBe("https://app.waslareev.dpdns.org/start?ref=AB2KZ");
    expect(links.customerDirect).toBe("https://t.me/ODD_R_BOT?start=ref_AB2KZ");
    expect(links.driverDirect).toBe("https://t.me/ODD_D_BOT?start=ref_AB2KZ");
    expect(links.miniappCustomer).toBe("https://t.me/ODD_R_BOT?startapp=ref_AB2KZ");
  });
});

// ---------------------------------------------------------------------------
// الخطّافاتُ — أفضلُ جهدٍ: فشلُ السجلِّ لا يُسقِطُ التسجيلَ
// ---------------------------------------------------------------------------

describe("خطّافاتُ الإحالةِ (أفضلُ جهدٍ)", () => {
  const failingStore = {
    bindUser: async () => err("STORE_ERROR"),
    ensureDriverMarketer: async () => err("STORE_ERROR"),
  } as unknown as ReferralStore;

  it("فشلُ التثبيتِ لا يمنعُ نجاحَ التسجيلِ ولا يرمي", async () => {
    const bound = await bindReferralAfterRegistration(
      TELEGRAM_ID,
      "customer" as const,
      "miniapp_direct" as const,
      { referrals: failingStore },
    );
    expect(bound.ok).toBe(false);
    if (!bound.ok) expect(bound.error).toBe("STORE_ERROR");
  });

  it("فشلُ تزويدِ السائقِ لا يمنعُ نجاحَ تسجيلِهِ ولا يرمي", async () => {
    const provisioned = await ensureDriverMarketerAfterRegistration(
      "3f1c9a02-4b7e-4d21-9f88-0a1b2c3d4e5f",
      { referrals: failingStore },
    );
    expect(provisioned.ok).toBe(false);
    if (!provisioned.ok) expect(provisioned.error).toBe("STORE_ERROR");
  });
});

// ---------------------------------------------------------------------------
// مساراتُ البوابةِ — سجلٌّ مزيَّفٌ يقيسُ الترجمةَ إلى رموزِ حالةٍ
// ---------------------------------------------------------------------------

function fakeStore(): { store: ReferralStore; visits: unknown[] } {
  const visits: unknown[] = [];
  const store: ReferralStore = {
    resolveCode: async (code: string) => {
      if (code === "AB2KZ") {
        return ok({
          ok: true as const,
          code: "AB2KZ",
          cityId: "c1",
          marketerId: "m1",
          kind: "driver" as const,
          displayName: "كابتن",
        });
      }
      return ok(null);
    },
    recordVisit: async (input: { code: string }) => {
      visits.push(input);
      return ok(true);
    },
    recordStart: async () => ok(true),
    bindUser: async () => ok({ bound: false as const, reason: "NO_PENDING_REFERRAL" as const }),
    ensureDriverMarketer: async () =>
      ok({ ok: true as const, created: false, marketerId: "m1", code: null }),
    ensureDriverMarketerByTelegram: async () =>
      ok({ ok: true as const, created: false, marketerId: "m1", code: null }),
    recordCompletedOrder: async () => ok([]),
    marketerSummary: async () => ok(null),
    marketerReferrals: async () => ok([]),
    registerIndependentMarketer: async () =>
      ok({ ok: true as const, created: true, marketerId: "m2", code: "XYZ98" }),
    recordRecruitStart: async () =>
      ok({ deduplicated: false, self: false, alreadyMarketer: false }),
    marketerRecruitment: async () => ok(null),
  };
  return { store, visits };
}

describe("مساراتُ الإحالةِ العامَّةُ (صفحةُ الهبوطِ)", () => {
  it("resolve: كودٌ صالحٌ موجودٌ 200، وكودٌ غيرُ موجودٍ 404، وصيغةٌ باطلةٌ 400", async () => {
    const { store } = fakeStore();
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
      },
    });

    const found = await call(app, "GET", "/v1/referral/resolve?code=AB2KZ");
    expect(found.status).toBe(200);
    expect(found.json.kind).toBe("driver");

    const missing = await call(app, "GET", "/v1/referral/resolve?code=ZZZZZ");
    expect(missing.status).toBe(404);
    expect(missing.json.error).toBe("CODE_NOT_FOUND");

    const invalid = await call(app, "GET", "/v1/referral/resolve?code=ab");
    expect(invalid.status).toBe(400);
    expect(invalid.json.error).toBe("CODE_INVALID");
  });

  it("visit: زيارةٌ تحليليّةٌ تُسجَّلُ بالقناةِ والهدفِ وتُجيبُ 201", async () => {
    const { store, visits } = fakeStore();
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
      },
    });

    const recorded = await call(app, "POST", "/v1/referral/visit", {
      body: { code: "AB2KZ", target: "driver", visitorHash: "h" },
    });
    expect(recorded.status).toBe(201);
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({ code: "AB2KZ", channel: "landing", target: "driver" });

    // جسمٌ غيرُ كائنٍ: 400 — الزيارةُ بلا كودٍ لا تُقبلُ أصلاً
    const invalidBody = await call(app, "POST", "/v1/referral/visit", {
      body: null,
    });
    expect(invalidBody.status).toBe(400);
    expect(invalidBody.json.error).toBe("INVALID_BODY");
  });

  it("غيابُ التركيبِ = لا مسارَ: 404 لا 503", async () => {
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
    });
    const missing = await call(app, "GET", "/v1/referral/resolve?code=AB2KZ");
    expect(missing.status).toBe(404);
  });

  it("رأسُ CORS من أصلِ الهبوطِ فقط حينَ يُهيَّأُ — لا `*`", async () => {
    const { store } = fakeStore();
    const base = {
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
    };
    const withOrigin = createServer({
      ...base,
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
        landingOrigin: "https://app.waslareev.dpdns.org",
      },
    });
    const response = await withOrigin.fetch(
      new Request("http://localhost/v1/referral/resolve?code=AB2KZ"),
    );
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "https://app.waslareev.dpdns.org",
    );

    const withoutOrigin = createServer({
      ...base,
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
      },
    });
    const plain = await withoutOrigin.fetch(
      new Request("http://localhost/v1/referral/resolve?code=AB2KZ"),
    );
    expect(plain.headers.get("access-control-allow-origin")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// لوحةُ المسوّقِ — المصادَقُّ ومسارُ «سائقٌ سُجِّلَ قبلَ المنظومةِ»
// ---------------------------------------------------------------------------

describe("لوحةُ المسوّقِ", () => {
  const summary = {
    ok: true as const,
    code: "AB2KZ",
    marketerKind: "driver" as const,
    visits: { total: 4, uniqueVisitors: 2, withoutRegistration: 1 },
    registrations: 2,
    drivers: { total: 1, qualified: 1, inProgress: 0, noCompletedOrders: 0 },
    customers: { total: 1, qualified: 0, inProgress: 1, noCompletedOrders: 0 },
    paidDrivers: 0,
    ledger: {
      pending: 10,
      underReview: 0,
      approved: 0,
      paid: 0,
      reversed: 0,
      rejected: 0,
      currency: "SAR",
    },
  };

  it("السائقُ بلا سجلٍّ يُزوَّدُ عندَ أوّلِ فتحٍ للوحةِ ثمّ يرى ملخّصَهُ", async () => {
    const { store } = fakeStore();
    let summaryCalls = 0;
    store.marketerSummary = async () => {
      summaryCalls += 1;
      // المرّةُ الأولى: لا سجلَّ؛ بعدَ التزويدِ: ملخّصٌ
      return ok(summaryCalls === 1 ? null : summary);
    };
    let ensured = 0;
    store.ensureDriverMarketerByTelegram = async () => {
      ensured += 1;
      return ok({ ok: true as const, created: true, marketerId: "m1", code: "AB2KZ" });
    };

    const deps = {
      sessions: createMiniAppSessionReader(SESSION_SECRET),
      referrals: store,
      links: async () =>
        ({
          landingBaseUrl: "https://app.waslareev.dpdns.org",
          riderBotUsername: "ODD_R_BOT",
          driverBotUsername: "ODD_D_BOT",
        }) as ReferralLinkBuilderDeps,
      now: () => NOW,
    };

    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
        panel: deps,
      },
    });

    const panel = await call(app, "GET", "/v1/referral/panel", {
      headers: { authorization: `Bearer ${tokenFor()}` },
    });
    expect(panel.status).toBe(200);
    expect(panel.json.ok).toBe(true);
    expect((panel.json.summary as Record<string, unknown>).code).toBe("AB2KZ");
    expect(ensured).toBe(1);
    expect(summaryCalls).toBe(2);
  });

  it("من ليسَ مسوّقاً ولا سائقاً يرى NOT_A_MARKETER (403) لا لوحةً فارغةً", async () => {
    const { store } = fakeStore();
    const deps = {
      sessions: createMiniAppSessionReader(SESSION_SECRET),
      referrals: store,
      links: async () => {
        throw new Error("لا يُنادى: لا لوحةَ لمن لا سجلَّ لهُ");
      },
      now: () => NOW,
    };
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
        panel: deps,
      },
    });

    const rejected = await call(app, "GET", "/v1/referral/panel", {
      headers: { authorization: `Bearer ${tokenFor()}` },
    });
    expect(rejected.status).toBe(403);
    expect(rejected.json.error).toBe("NOT_A_MARKETER");
  });

  it("بلا رمزِ جلسةٍ: 401 SESSION_REQUIRED", async () => {
    const { store } = fakeStore();
    const deps = {
      sessions: createMiniAppSessionReader(SESSION_SECRET),
      referrals: store,
      links: async () => ({}) as ReferralLinkBuilderDeps,
      now: () => NOW,
    };
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
        panel: deps,
      },
    });
    const anonymous = await call(app, "GET", "/v1/referral/panel");
    expect(anonymous.status).toBe(401);
    expect(anonymous.json.error).toBe("SESSION_REQUIRED");
  });

  it("تسجيلُ مسوّقٍ مستقلٍّ يرفضُ بلا موافقةٍ على الشروطِ ويقبلُ بها", async () => {
    const { store } = fakeStore();
    const deps = {
      sessions: createMiniAppSessionReader(SESSION_SECRET),
      referrals: store,
      links: async () => ({}) as ReferralLinkBuilderDeps,
      now: () => NOW,
    };
    const app = createServer({
      health: { now: () => NOW, startedAt: NOW, env: FULL_ENV },
      webhook: { webhookSecret: "x", handler: { handle: async () => true } },
      referral: {
        referrals: store,
        cities: { listActive: async () => ok([]) },
        panel: deps,
      },
    });

    const authedHeaders = { authorization: `Bearer ${tokenFor()}` };
    const noTerms = await call(app, "POST", "/v1/partner/register", {
      body: { fullName: "مسوّق تجريبي", cityId: "c1", termsAccepted: false },
      headers: authedHeaders,
    });
    expect(noTerms.status).toBe(400);
    expect(noTerms.json.error).toBe("TERMS_NOT_ACCEPTED");

    const shortName = await call(app, "POST", "/v1/partner/register", {
      body: { fullName: "عب", cityId: "c1", termsAccepted: true },
      headers: authedHeaders,
    });
    expect(shortName.status).toBe(400);
    expect(shortName.json.error).toBe("NAME_INVALID");

    // قبولٌ كاملٌ: السجلُّ المزيَّفُ يعيدُ التسجيلَ الناجحَ
    store.registerIndependentMarketer = async () =>
      ok({ ok: true as const, created: true, marketerId: "m2", code: "XYZ98" });
    const registered = await call(app, "POST", "/v1/partner/register", {
      body: {
        fullName: "مسوّق تجريبي",
        cityId: "c1",
        email: "marketer@example.com",
        phone: "0500000000",
        termsAccepted: true,
      },
      headers: authedHeaders,
    });
    expect(registered.status).toBe(201);
    expect(registered.json.code).toBe("XYZ98");
  });
});
