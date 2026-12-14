/**
 * الغرض: **قياسُ الإنفاذِ لا الإعلانِ** — موجِّهاتٌ حقيقيّةٌ تُنادى عبرَ `fetch`
 *   بحاصرٍ حقيقيٍّ في الذاكرةِ، فيُقاسُ `429` ورأسُ `Retry-After` فوقَ الحدِّ
 *   والنجاحُ دونَه (`SEC-07`).
 * الحالة: منفّذ فعلياً — 2026-09-17.
 * ينتمي إلى: tests/unit
 * يُستخدَمُ من: `bun test tests/unit` في `verify`.
 * يحرسُه: نفسُه.
 * الحاكم: `docs/adr/0139-an-unlisted-exposed-route-is-an-unlimited-route.md`
 *
 * ## لِمَ هذا الملفُّ شرطٌ لِـ`SEC-07` ولا يكفي الحاجزُ الساكنُ
 *
 * `scripts/check-rate-limit-coverage.ts` يُطابِقُ سِجلّاً بشيفرةٍ — **وذاكَ إعلانٌ**.
 * ولو كانَ `rateLimitRejection` يُرجِعُ `null` دائماً لَبقيَ الحاجزُ أخضرَ والأبوابُ
 * مفتوحةً. فههنا يُقاسُ الجوابُ من موجِّهٍ حقيقيٍّ: رقمُ الحالةِ والرأسُ.
 *
 * ## وما لا يقيسُه هذا الملفُّ عن قصدٍ
 *
 * - **لا يقيسُ نافذةً مشتركةً بينَ مثيلَينِ**: حاصرُ الذاكرةِ يَحُدُّ عمليّةً واحدةً،
 *   وذاكَ يُقاسُ بِـRedis حقيقيٍّ في
 *   `tests/integration/rate-limit-shared-window.test.ts`.
 * - **لا يقيسُ انتهاءَ النافذةِ بالزمنِ**: انتظارُ ستّينَ ثانيةً في `verify` ثمنٌ بلا
 *   مقابلٍ، وانتهاءُ النافذةِ مقيسٌ في `tests/unit/rate-limit.test.ts` بحاصرٍ
 *   مباشرةً.
 * - **لا يُهيِّئُ التبعيّاتَ الحقيقيّةَ**: الأبوابُ ههنا غيرُ مُهيَّأةٍ فتُجيبُ `503`
 *   دونَ الحدِّ — **وهذا هوَ الفرقُ المقيسُ**: `503` تعني «مرَّ الحاصرُ» و`429` تعني
 *   «رُدَّ». ولو كانَ الحدُّ بعدَ فحصِ التهيئةِ لَما ظهرَ `429` أصلاً.
 */

import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createPublicSecurityHeaders } from "../../apps/gateway/src/public/security-headers.ts";
import {
  createMemoryRateLimiter,
  type RateLimiter,
} from "../../apps/gateway/src/rate-limit/fixed-window.ts";
import { ROUTE_POLICIES } from "../../apps/gateway/src/rate-limit/policy.ts";
import { createAdminUiRoutes } from "../../apps/gateway/src/routes/admin-ui.ts";
import { createCoreEventIntakeRoutes } from "../../apps/gateway/src/routes/core-event-intake.ts";
import { createDirectChatRoutes } from "../../apps/gateway/src/routes/direct-chat.ts";
import { createMapTileRoutes } from "../../apps/gateway/src/routes/map-tiles.ts";
import { createPaymentWebhookRoutes } from "../../apps/gateway/src/routes/payment-webhook.ts";
import { createPolicyRoutes } from "../../apps/gateway/src/routes/policy.ts";
import { createPublicTrackingRoutes } from "../../apps/gateway/src/routes/public-tracking.ts";
import { createReferralRoutes } from "../../apps/gateway/src/routes/referral.ts";
import { createSessionRefreshRoutes } from "../../apps/gateway/src/routes/session-refresh.ts";
import { createSessionTelegramRoutes } from "../../apps/gateway/src/routes/session-telegram.ts";

const LIMIT = { limit: 2, windowSeconds: 60 } as const;
const TOKEN = "a".repeat(32);

interface Probe {
  readonly name: string;
  readonly app: { fetch: (request: Request) => Response | Promise<Response> };
  readonly request: () => Request;
}

function post(path: string): Request {
  return new Request(`http://gate.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
    body: JSON.stringify({ probe: true }),
  });
}

function get(path: string): Request {
  return new Request(`http://gate.test${path}`, {
    headers: { "x-forwarded-for": "203.0.113.7" },
  });
}

const PROBES: readonly Probe[] = [
  {
    name: "POST /v1/session/telegram",
    app: createSessionTelegramRoutes({ limits: { perAddress: createMemoryRateLimiter(LIMIT) } }),
    request: () => post("/v1/session/telegram"),
  },
  {
    name: "POST /v1/session/refresh",
    app: createSessionRefreshRoutes({ limits: { perAddress: createMemoryRateLimiter(LIMIT) } }),
    request: () => post("/v1/session/refresh"),
  },
  {
    name: "POST /webhook/payment",
    app: createPaymentWebhookRoutes({
      confirmDeps: {} as never,
      limits: { perAddress: createMemoryRateLimiter(LIMIT) },
    }),
    request: () => post("/webhook/payment"),
  },
  {
    name: "POST /webhook/core-events",
    app: createCoreEventIntakeRoutes({
      lifecycle: {} as never,
      limits: { perAddress: createMemoryRateLimiter(LIMIT) },
    }),
    request: () => post("/webhook/core-events"),
  },
  {
    name: "GET /track/:token",
    app: trackingApp(),
    request: () => get(`/track/${TOKEN}`),
  },
  {
    name: "GET /api/track/:token/position",
    app: trackingApp(),
    request: () => get(`/api/track/${TOKEN}/position`),
  },
  {
    name: "GET /v1/policy",
    app: createPolicyRoutes({ perAddress: createMemoryRateLimiter(LIMIT) }),
    request: () => get("/v1/policy?city_id=00000000-0000-0000-0000-000000000000"),
  },
  {
    // `WR-45`: مساراتُ الإحالةِ العامَّةُ — الحاصرُ قبلَ أيِّ عملٍ فتُقاسُ بلا
    // تبعيّاتٍ حقيقيّةٍ: ما دونَ الحدِّ خطأٌ (400/404/500) وما فوقَهُ ردٌّ (429).
    name: "POST /v1/referral/visit",
    app: referralGate({
      limits: { visitPerAddress: createMemoryRateLimiter(LIMIT) },
    }),
    request: () => post("/v1/referral/visit"),
  },
  {
    name: "GET /v1/referral/resolve",
    app: referralGate({
      limits: { resolvePerAddress: createMemoryRateLimiter(LIMIT) },
    }),
    request: () => get("/v1/referral/resolve?code=ANG001"),
  },
  {
    name: "GET /v1/partner/cities",
    app: referralGate({
      limits: { citiesPerAddress: createMemoryRateLimiter(LIMIT) },
    }),
    request: () => get("/v1/partner/cities"),
  },
  {
    // `WR-47`: حدثُ حملةٍ من المتصفّحِ — الحاصرُ قبلَ قراءةِ الجسمِ وقبلَ المخزن.
    name: "POST /v1/partner/campaign-event",
    app: referralGate({
      limits: { campaignEventPerAddress: createMemoryRateLimiter(LIMIT) },
    }),
    request: () => post("/v1/partner/campaign-event"),
  },
  {
    // `WR-44`: بلاطةٌ خارجَ المدنِ تُرَدُّ 404 بلا نداءٍ صادرٍ — فالحدُّ يُقاسُ بلا شبكةٍ.
    name: "GET /v1/map/tile",
    app: createMapTileRoutes({ perAddress: createMemoryRateLimiter(LIMIT) }),
    request: () => get("/v1/map/tile?z=12&x=0&y=0"),
  },
  {
    // `SEC-21` · ADR 0176: البابُ الموازيُّ يُطرَقُ بلا جلسةٍ — والاسمُ المجهولُ
    // لا صفَّ لهُ في القاعدةِ فلا يلمسُهُ إقفالُها: العدّادُ في الذاكرةِ هوَ ما
    // يُقاسُ ههنا. الموجِّهُ يُبنى بتبعيّاتٍ فارغةٍ كسائرِ القياساتِ: الحاصرُ
    // **قبلَ** كلِّ عملٍ، فالردُّ فوقَ الحدِّ يأتي قبلَ أن يُفتَحَ اتصالُ قاعدةٍ.
    name: "POST /admin/login/break-glass",
    app: adminGate({ limits: { breakGlassLoginPerAddress: createMemoryRateLimiter(LIMIT) } }),
    request: () =>
      new Request("http://gate.test/admin/login/break-glass", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.7" },
        body: new FormData(),
      }),
  },
  {
    // `WR-73` · ADR 0335: رابطُ قراءةِ وسيطِ المحادثةِ المباشرة — طلبٌ بلا جلسةٍ يُرَدُّ 401 دونَ
    // الحدِّ و429 فوقَه؛ والحاصرُ قبلَ الجلسةِ والتحقّقِ والقاعدةِ والتخزين.
    name: "GET /v1/direct/media/:token",
    app: directMediaGate(createMemoryRateLimiter(LIMIT)),
    request: () => get(`/v1/direct/media/${DIRECT_MEDIA_TOKEN}`),
  },
];

/**
 * الموجِّهُ يُبنى مركَّبًا تحت `/admin` كما في `mount.ts` — قياسُ المسارِ الحقيقيِّ
 * لا المسارِ المجرَّدِ: قاعدةُ «الأخصُّ أوّلًا» في التركيبِ جزءٌ من السلوكِ.
 */
function adminGate(limits: {
  readonly limits?: { readonly breakGlassLoginPerAddress: RateLimiter };
}): Hono {
  const app = new Hono();
  app.route(
    "/admin",
    createAdminUiRoutes({
      sql: {} as never,
      auth: {} as never,
      codeSender: { send: async () => true },
      ...limits,
    }),
  );
  return app;
}

/** `WR-73`: رمزٌ بشكلِ الرابطِ (حمولةٌ ثمَّ نقطةٌ ثمَّ 43 حرفًا) لا يحملُ توقيعًا صحيحًا. */
const DIRECT_MEDIA_TOKEN = `${"A".repeat(32)}.${"B".repeat(43)}`;

/** `WR-73`: موجِّهُ المحادثةِ المباشرةِ بفاتحِ وسائطَ يرفضُ كلَّ رمزٍ — الحدُّ هوَ المقيس. */
function directMediaGate(limiter?: RateLimiter): Hono {
  return createDirectChatRoutes({
    chat: {} as never,
    directMediaOpen: {
      sessions: {} as never,
      now: () => new Date(),
      links: { verify: () => null },
      store: {} as never,
      objects: {} as never,
    } as never,
    ...(limiter === undefined ? {} : { directMediaLimiter: limiter }),
  } as never);
}

/** `WR-45`: موجِّهُ الإحالةِ بتبعيّاتٍ فارغةٍ — الحاصرُ قبلَ كلِّ عملٍ. */
function referralGate(limits?: {
  readonly limits?: Partial<
    Record<
      "visitPerAddress" | "resolvePerAddress" | "citiesPerAddress" | "campaignEventPerAddress",
      RateLimiter
    >
  >;
}): Hono {
  return createReferralRoutes({
    referrals: {} as never,
    cities: {} as never,
    ...(limits ?? {}),
  });
}

function trackingApp(): ReturnType<typeof createPublicTrackingRoutes> {
  return createPublicTrackingRoutes({
    tokens: {
      // رمزٌ «غيرُ صالحٍ» في القياسِ: يُصيَّرُ «غيرُ موجودٍ» دونَ الحدِّ، فيُقاسُ
      // الفرقُ بينَ مرورٍ (404) وردٍّ (429) لا بينَ نجاحٍ وعطلٍ.
      read: async () => ({ ok: true as const, value: { kind: "invalid" as const } }),
    } as never,
    mapStyle: { configured: false, reason: "بلا خريطةٍ في القياسِ" },
    scriptUrl: "https://cdn.test/maplibre.js",
    stylesheetUrl: "https://cdn.test/maplibre.css",
    integrity: "sha384-test",
    securityHeaders: createPublicSecurityHeaders({
      mapOrigins: [],
      scriptOrigin: "https://cdn.test",
    }),
    limits: {
      perTokenPage: createMemoryRateLimiter(LIMIT),
      perTokenPosition: createMemoryRateLimiter(LIMIT),
    },
  });
}

describe("تحديدُ المعدَّلِ مقيسٌ على الردِّ لا مُعلَنٌ في سِجلٍّ (SEC-07)", () => {
  for (const probe of PROBES) {
    test(`${probe.name}: يمرُّ دونَ الحدِّ ثمَّ يُرَدُّ 429 معَ Retry-After فوقَه`, async () => {
      const first = await probe.app.fetch(probe.request());
      const second = await probe.app.fetch(probe.request());
      expect(first.status).not.toBe(429);
      expect(second.status).not.toBe(429);

      const third = await probe.app.fetch(probe.request());
      expect(third.status).toBe(429);
      // **الرأسُ ليسَ تجميلاً**: بدونَه يُعيدُ العميلُ فوراً فيصيرُ الحدُّ مُضاعِفاً للحِمْلِ.
      const retryAfter = third.headers.get("retry-after");
      expect(retryAfter).not.toBeNull();
      expect(Number(retryAfter)).toBeGreaterThan(0);
      expect(await third.json()).toEqual({ ok: false, error: "RATE_LIMITED" });
    });

    test(`${probe.name}: بلا حاصرٍ مُركَّبٍ لا يُرَدُّ أحدٌ — والتدهورُ مُعلَنٌ لا مُخفىً`, async () => {
      // إيجابيّةُ ضبطٍ معكوسةٌ: لو كانَ `429` يأتي من غيرِ الحاصرِ لَظهرَ ههنا أيضاً.
      const unlimited = unlimitedFor(probe.name);
      if (unlimited === null) return;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const response = await unlimited.fetch(probe.request());
        expect(response.status).not.toBe(429);
      }
    });
  }

  test("كلُّ مسارٍ محدودٍ في السِجلِّ مقيسٌ ههنا — لا يُعلَنُ حدٌّ لا يُقاسُ", () => {
    const limited = ROUTE_POLICIES.filter((policy) => policy.limits.length > 0).map(
      (policy) => `${policy.method} ${policy.path}`,
    );
    const measured = new Set(PROBES.map((probe) => probe.name));
    // الويبهوكُ التلغرامي ومسارُ الموقعِ مقيسانِ في ملفَّيهما القائمَينِ
    // (`tests/unit/rate-limit.test.ts` و`tests/unit/driver-location-route.test.ts`)،
    // فيُستثنيانِ **بالتسميةِ لا بالسكوتِ**. وويبهوكُ بوتِ الشركاءِ (WR-46) مقيسٌ في
    // `tests/unit/rate-limit.test.ts` («تحديدُ معدّلِ ويبهوكِ بوتِ الشركاء»).
    const measuredElsewhere = new Set([
      "POST /webhook/telegram/:bot",
      "POST /webhook/telegram/partners/hook",
      // بوتُ الدعمِ: مقيسٌ في `tests/unit/support-live-chat.test.ts` («تحديدُ معدّلِ ويبهوكِ بوتِ الدعم»).
      "POST /webhook/telegram/support/hook",
      "POST /v1/driver/location",
      // WR-58: مرآةُ زيارةِ الصفحةِ — مقيسةٌ في `tests/unit/wr-58-visitors.test.ts`
      // («يجيبُ 204 فوراً ويعدُّ بعدَه، والحدُّ يُسكِتُ بلا خطأ»): ما تجاوزَ الحدَّ لا يُعَدّ.
      "POST /internal/site-visit",
      // WR-62: «بطاقةُ هويّتي» و«شبكتي» — مقيسةٌ بأرقامِ السِجلِّ نفسِها في
      // `tests/unit/wr-62-network-routes.test.ts` («الحدودُ بأرقامِ السِجلِّ نفسِها تُطبَّقُ فعليًّا»):
      // 100/ساعة و60/دقيقة لـresolve، و60/دقيقة للبطاقة، و5/ساعة للتدوير — كلٌّ حتى 429.
      "GET /v1/me/wasla-card",
      "POST /v1/me/wasla-card/rotate",
      "POST /v1/network/resolve",
      // WR-64: شبكةُ الثقة — مقيسةٌ بأرقامِ السِجلِّ نفسِها حتى 429 في
      // `tests/unit/wr-64-network-routes.test.ts` («الحدودُ بأرقامِ السِجلِّ نفسِها تُطبَّقُ فعليًّا (429)»):
      // 60/دقيقة للعنوانِ و100/ساعة للمستخدمِ في people، و60/ساعة للأوامر، و120/ساعة للقراءتَين.
      "GET /v1/network/overview",
      "POST /v1/network/people",
      "GET /v1/network/circles/:circleId",
      "POST /v1/network/commands",
      // WR-65: العدُّ الحيُّ لسائقي الدائرة — مقيسٌ بأرقامِ السِجلِّ حتى 429 في
      // `tests/unit/wr-65-circle-first.test.ts` (120/ساعة للمستخدم).
      "GET /v1/network/circle-first",
      // WR-66: رحلاتُ الدائرةِ المتكرّرة — مقيسانِ بأرقامِ السِجلِّ حتى 429 في
      // `tests/unit/wr-66-mobility-routes.test.ts` (120/ساعة للنظرة، و60/ساعة للأوامر).
      "GET /v1/network/mobility",
      "POST /v1/network/mobility/commands",
      // WR-92: «تسجيل الدخول بتيليجرام» — مقيسٌ بأرقامِ السِجلِّ حتى 429 في
      // `tests/unit/telegram-login-widget.test.ts` (30/دقيقة للعنوان).
      "POST /v1/session/telegram-login",
      // WR-89/WR-90: سوقُ Move — الستّةُ مقيسةٌ بأرقامِ السِجلِّ حتى 429 في
      // `tests/unit/move-market-routes.test.ts` («الحدودُ الستّةُ بأرقامِ السِجلِّ نفسِها حتى 429»).
      "GET /v1/move/catalog",
      "GET /v1/move/explore",
      "GET /v1/move/offerings/:offeringId",
      "GET /v1/move/me",
      "GET /v1/move/bookings/:bookingId",
      // WR-96: «مواردي» — مقيسةٌ حتى 429 في `tests/unit/move-market-routes.test.ts` كأخواتِها.
      "GET /v1/move/resources",
      "POST /v1/move/commands",
      // WR-87: ربطُ الحسابِ بـCORE — الثلاثةُ مقيسةٌ بأرقامِ السِجلِّ حتى 429 في
      // `tests/unit/move-core-link-routes.test.ts` («الحدودُ الثلاثةُ بأرقامِ السِجلِّ نفسِها حتى 429»).
      "GET /v1/move/identity/core-link",
      "POST /v1/move/identity/core-link",
      "POST /v1/move/identity/core-link/unlink",
    ]);
    const unmeasured = limited.filter(
      (name) => !measured.has(name) && !measuredElsewhere.has(name),
    );
    expect(unmeasured).toEqual([]);
  });
});

function unlimitedFor(
  name: string,
): { fetch: (request: Request) => Response | Promise<Response> } | null {
  switch (name) {
    case "POST /v1/session/telegram":
      return createSessionTelegramRoutes({});
    case "POST /v1/session/refresh":
      return createSessionRefreshRoutes({});
    case "POST /webhook/payment":
      return createPaymentWebhookRoutes({ confirmDeps: {} as never });
    case "POST /webhook/core-events":
      return createCoreEventIntakeRoutes({ lifecycle: {} as never });
    case "GET /v1/policy":
      return createPolicyRoutes({});
    case "GET /v1/map/tile":
      return createMapTileRoutes({});
    case "POST /admin/login/break-glass":
      return adminGate({});
    case "POST /v1/referral/visit":
    case "GET /v1/referral/resolve":
    case "GET /v1/partner/cities":
    case "POST /v1/partner/campaign-event":
      return referralGate({});
    case "GET /v1/direct/media/:token":
      return directMediaGate();
    default:
      return null;
  }
}
