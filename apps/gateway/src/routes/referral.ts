/**
 * الغرض: مساراتُ منظومةِ الإحالاتِ — العامَّةُ منها لصفحةِ الهبوطِ (تسجيلُ الزيارةِ
 *   والتحقُّقُ من الكودِ قبلَ عرضِ أيِّ شيءٍ)، والمصادَقُّةُ منها للوحةِ المسوّقِ
 *   (السائقُ الشريكُ في الميني‌آبِ والمسوّقُ المستقلُّ في لوحةِ الشركاءِ). الهويّةُ
 *   منَ الجلسةِ الموقَّعةِ لا منَ الطلبِ، والحسابُ كلُّهُ من دوالِّ القاعدةِ الذرّيّةِ.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: apps/gateway/src/routes
 * يُتوقع أن يستخدمه لاحقاً: `apps/gateway/src/server.ts` عبر تركيبٍ اختياري ·
 *   صفحةُ الهبوطِ (`deploy/casaos/start-media/start.html`) ·
 *   لوحةُ الشركاءِ (`deploy/casaos/start-media/partner.html`) ·
 *   سطحُ السائقِ في الميني‌آبِ
 *
 * المسارُ رقيقٌ عمداً: التحقّقُ في `packages/application/referral`، وهنا ترجمةُ
 * النتيجةِ إلى رمزِ حالةٍ فقط.
 */

import { createHmac } from "node:crypto";
import { Hono } from "hono";
import type { CityDirectory } from "../../../../packages/application/bots/types.ts";
import {
  type IndependentMarketerErrorCode,
  type MarketerPanelDeps,
  type MarketerPanelErrorCode,
  readMarketerPanel,
  readMarketerReferrals,
  readRecruitmentPanel,
  registerIndependentMarketer,
} from "../../../../packages/application/referral/marketer-panel.ts";
import {
  clientCampaignEventOf,
  type PartnerCampaignStore,
  partnerCampaignKeyOf,
  partnerCampaignSourceOf,
  riyadhDayOf,
} from "../../../../packages/application/referral/partner-campaign.ts";
import type { ReferralStore } from "../../../../packages/application/referral/ports.ts";
import { isValidReferralCode } from "../../../../packages/application/referral/referral-links.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";
import { bearerTokenFrom } from "./me.ts";

export interface ReferralRouteDependencies {
  readonly panel?: MarketerPanelDeps;
  readonly referrals: ReferralStore;
  /** قائمةُ المدنِ المفعَّلةِ لاستمارةِ المسوّقِ المستقلِّ. */
  readonly cities: CityDirectory;
  /**
   * أصلُ صفحةِ الهبوطِ (`REFERRAL_LANDING_ORIGIN`) — رأسُ `Access-Control-Allow-Origin`
   * لمسارَي الزيارةِ والتحقُّقِ لا `*`: الصفحةُ تعملُ في المتصفّحِ على أصلٍ آخرَ
   * منَ البوابةِ. غيابُه = لا رأسَ ولا مسارَ خياراتٍ: نداءُ المتصفّحِ يُرفَضُ
   * منَ المتصفّحِ نفسِه لا منّا.
   */
  readonly landingOrigin?: string | undefined;
  /**
   * حدودُ معدَّلِ مسارَي الهبوطِ العامَّينِ ومدياتِ الاستمارةِ — العنوانُ مفتاحُ
   * العدِّ لأنَّ المنادي لا هويّةَ له بعدُ (`SEC-07` · ADR 0139). الغيابُ لا
   * يُعطِّلُ المسارَ: يُعدُّ النداءُ غيرَ محدودٍ **بعدَّادِ الذاكرةِ** لا بلا
   * عدٍّ، والسِجلُّ (`rate-limit/policy.ts`) يصرّحُ بالقيمةِ المُركَّبةِ.
   */
  readonly limits?: {
    readonly visitPerAddress?: RateLimiter;
    readonly resolvePerAddress?: RateLimiter;
    readonly citiesPerAddress?: RateLimiter;
    readonly campaignEventPerAddress?: RateLimiter;
  };
  /**
   * `WR-47`: أحداثُ قمعِ حملاتِ الشركاءِ — منفصلةٌ عن إسنادِ الإحالةِ (`ADR 0310`).
   * `hashKey` مفتاحُ بصمةِ الزائرِ اليوميّةِ (مشتقٌّ من سرٍّ خادميٍّ، لا يُرسَلُ أبداً).
   * غيابُه = المسارُ يُجيبُ `202` بلا كتابةٍ: التتبّعُ لا يُسقِطُ الصفحة.
   */
  readonly campaign?: {
    readonly store: PartnerCampaignStore;
    readonly hashKey: string;
    readonly now?: () => Date;
  };
  readonly log?: ((message: string, meta: Record<string, unknown>) => void) | undefined;
}

function corsHeaders(origin: string | undefined): Record<string, string> {
  if (origin === undefined || origin === "") return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/** حدُّ الجسمِ: كودٌ وهدفٌ وبصمةُ زائرٍ — أقلُّ من كيلوبايتٍ. */
export const REFERRAL_MAX_BYTES = 1024;

const PANEL_STATUS: Readonly<Record<MarketerPanelErrorCode, 400 | 401 | 403 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_REJECTED: 401,
  PANEL_NOT_AVAILABLE: 503,
  NOT_A_MARKETER: 403,
};

const REGISTER_HTTP: Readonly<Record<IndependentMarketerErrorCode, 400 | 401 | 403 | 409 | 503>> = {
  SESSION_REQUIRED: 401,
  SESSION_REJECTED: 401,
  TERMS_NOT_ACCEPTED: 400,
  NAME_INVALID: 400,
  EMAIL_INVALID: 400,
  PHONE_INVALID: 400,
  CITY_NOT_AVAILABLE: 400,
  ALREADY_REGISTERED: 409,
  REGISTRATION_FAILED: 503,
};

/** بصمةُ زائرٍ يوميّةٌ: HMAC(مفتاحٌ، يومٌ|عنوانٌ|وكيلٌ) — لا يُخزَّنُ العنوانُ ولا الوكيل. */
export function dailyVisitorHash(key: string, now: Date, address: string, agent: string): string {
  return createHmac("sha256", key)
    .update(`${riyadhDayOf(now)}|${address}|${agent.slice(0, 256)}`)
    .digest("hex")
    .slice(0, 32);
}

export function createReferralRoutes(deps: ReferralRouteDependencies): Hono {
  const app = new Hono();

  // ---------------------------------------------------------------------------
  // عامٌّ — صفحةُ الهبوطِ: التحقُّقُ من الكودِ قبلَ عرضِ أيِّ شيءٍ.
  // ---------------------------------------------------------------------------
  const landingCors = corsHeaders(deps.landingOrigin);

  // خياراتُ ما قبلَ الطيرانِ لمسارَي الهبوطِ — لا مصادقةَ فيها ولا حالة.
  app.options("/v1/referral/resolve", (c) => c.body(null, 204, landingCors));
  app.options("/v1/referral/visit", (c) => c.body(null, 204, landingCors));

  app.get("/v1/referral/resolve", async (c) => {
    // الحدُّ قبلَ الاستفسارِ: قاموسُ أكوادٍ لا هويّةَ للمنادي فيه، فالعدُّ
    // بالعنوانِ يُبطِئُ التعدادَ الموزَّعَ للأكوادِ (SEC-07 · ADR 0139).
    const exceededResolve = rateLimitRejection(
      c,
      await deps.limits?.resolvePerAddress?.hit(
        `referral-resolve:${clientAddress(c.req.header("x-forwarded-for"))}`,
      ),
    );
    if (exceededResolve !== null) return exceededResolve;
    const code = c.req.query("code") ?? "";
    if (!isValidReferralCode(code)) {
      return c.json({ ok: false, error: "CODE_INVALID" }, 400, landingCors);
    }
    const resolved = await deps.referrals.resolveCode(code);
    if (!resolved.ok) {
      return c.json({ ok: false, error: "RESOLVE_NOT_AVAILABLE" }, 503, landingCors);
    }
    if (resolved.value === null) {
      return c.json({ ok: false, error: "CODE_NOT_FOUND" }, 404, landingCors);
    }
    return c.json(
      {
        ok: true,
        code: resolved.value.code,
        kind: resolved.value.kind,
        displayName: resolved.value.displayName,
      },
      200,
      landingCors,
    );
  });

  // ---------------------------------------------------------------------------
  // عامٌّ — صفحةُ الهبوطِ: زيارةٌ تحليليّةٌ لا إسنادَ فيها ولا مكافأة. لا رمزَ
  // جلسةَ بعدُ: الزائرُ لم يدخلِ التطبيقَ ولا البوتَ، وبصمةُ الزائرِ هاشٌ لا
  // هوية. الحدُّ يمنعُ تحويلَ المسارِ إلى لوحِ كتابةٍ حرٍّ.
  // ---------------------------------------------------------------------------
  app.post("/v1/referral/visit", async (c) => {
    // الحدُّ قبلَ قراءةِ الجسمِ وقبلَ الكتابةِ: الزيارةُ كتابةُ قاعدةٍ من
    // مجهولٍ، فالعدُّ بالعنوانِ يمنعُ تحويلَ صفحةِ الهبوطِ إلى مدفعِ إغراقٍ
    // (SEC-07 · ADR 0139).
    const exceededVisit = rateLimitRejection(
      c,
      await deps.limits?.visitPerAddress?.hit(
        `referral-visit:${clientAddress(c.req.header("x-forwarded-for"))}`,
      ),
    );
    if (exceededVisit !== null) return exceededVisit;
    const declared = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > REFERRAL_MAX_BYTES) {
      return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ ok: false, error: "INVALID_BODY" }, 400);
    }
    const code = typeof body.code === "string" ? body.code : "";
    if (!isValidReferralCode(code)) {
      return c.json({ ok: false, error: "CODE_INVALID" }, 400);
    }
    const target = body.target === "driver" || body.target === "customer" ? body.target : null;
    const visitorHash =
      typeof body.visitorHash === "string" && body.visitorHash.length <= 128
        ? body.visitorHash
        : null;
    const recorded = await deps.referrals.recordVisit({
      code,
      channel: "landing",
      target,
      visitorHash,
      telegramId: null,
      campaignKey: null,
    });
    if (!recorded.ok) {
      return c.json({ ok: false, error: "VISIT_NOT_RECORDED" }, 503, landingCors);
    }
    return c.json({ ok: true }, 201, landingCors);
  });

  // ---------------------------------------------------------------------------
  // عامٌّ — `WR-47`: حدثُ قمعِ حملةِ الشركاءِ (زيارةٌ، زرُّ تيليجرامَ، فتحُ اللوحةِ،
  // بدءُ التسجيلِ). نفسُ الأصلِ (`app.*`) فلا CORS. لا هويّةَ في الجسمِ ولا في الصفِّ.
  // ---------------------------------------------------------------------------
  app.post("/v1/partner/campaign-event", async (c) => {
    const address = clientAddress(c.req.header("x-forwarded-for"));
    const exceeded = rateLimitRejection(
      c,
      await deps.limits?.campaignEventPerAddress?.hit(`partner-campaign:${address}`),
    );
    if (exceeded !== null) return exceeded;
    const declared = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > REFERRAL_MAX_BYTES) {
      return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const body = await c.req.json().catch(() => null);
    const campaign = deps.campaign;
    const visitorHash =
      campaign === undefined
        ? null
        : dailyVisitorHash(
            campaign.hashKey,
            (campaign.now ?? (() => new Date()))(),
            address,
            c.req.header("user-agent") ?? "",
          );
    const event = clientCampaignEventOf(body, visitorHash);
    if (event === null) return c.json({ ok: false, error: "INVALID_EVENT" }, 400);
    if (campaign === undefined) return c.json({ ok: true, recorded: false }, 202);
    const recorded = await campaign.store.record(event);
    if (!recorded) deps.log?.("partner_campaign.record_failed", { stage: event.stage });
    return c.json({ ok: true, recorded }, recorded ? 201 : 202);
  });

  // ---------------------------------------------------------------------------
  // مصادَقٌّ — لوحةُ المسوّقِ (السائقُ الشريكُ في الميني‌آبِ والمستقلُّ في لوحةِ
  // الشركاءِ): ملخّصٌ وروابطُ جاهزةٌ للنسخِ والمشاركةِ.
  // ---------------------------------------------------------------------------
  app.get("/v1/referral/panel", async (c) => {
    if (deps.panel === undefined) {
      deps.log?.("referral.panel_route_disabled", {});
      return c.json({ ok: false, error: "PANEL_NOT_AVAILABLE" }, 503);
    }
    const accessToken = bearerTokenFrom(c.req.header("authorization"));
    const panel = await readMarketerPanel(accessToken, deps.panel);
    if (!panel.ok) {
      return c.json({ ok: false, error: panel.error }, PANEL_STATUS[panel.error]);
    }
    return c.json({ ok: true, summary: panel.value.summary, links: panel.value.links });
  });

  app.get("/v1/referral/panel/referrals", async (c) => {
    if (deps.panel === undefined) {
      return c.json({ ok: false, error: "PANEL_NOT_AVAILABLE" }, 503);
    }
    const kind = c.req.query("kind") === "driver" ? "driver" : "customer";
    const limitRaw = Number.parseInt(c.req.query("limit") ?? "50", 10);
    const offsetRaw = Number.parseInt(c.req.query("offset") ?? "0", 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;
    const accessToken = bearerTokenFrom(c.req.header("authorization"));
    const referrals = await readMarketerReferrals(accessToken, kind, limit, offset, deps.panel);
    if (!referrals.ok) {
      return c.json({ ok: false, error: referrals.error }, PANEL_STATUS[referrals.error]);
    }
    return c.json({ ok: true, kind, items: referrals.value });
  });

  // `WR-48`: قسمُ «استقطب مسوّقين واربح» — رابطُ الدعوةِ والعدّاداتُ وقائمةُ التقدّم.
  app.get("/v1/referral/panel/recruits", async (c) => {
    if (deps.panel === undefined) {
      return c.json({ ok: false, error: "PANEL_NOT_AVAILABLE" }, 503);
    }
    const limitRaw = Number.parseInt(c.req.query("limit") ?? "50", 10);
    const offsetRaw = Number.parseInt(c.req.query("offset") ?? "0", 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;
    const accessToken = bearerTokenFrom(c.req.header("authorization"));
    const recruits = await readRecruitmentPanel(accessToken, limit, offset, deps.panel);
    if (!recruits.ok) {
      return c.json({ ok: false, error: recruits.error }, PANEL_STATUS[recruits.error]);
    }
    return c.json({ ok: true, link: recruits.value.link, ...recruits.value.panel });
  });

  // ---------------------------------------------------------------------------
  // لوحةُ الشركاءِ — المدنُ المفعَّلةُ للاستمارةِ، وتسجيلُ مسوّقٍ مستقلٍّ.
  // ---------------------------------------------------------------------------
  app.get("/v1/partner/cities", async (c) => {
    // قراءةٌ خفيفةٌ من مجهولٍ — تُعدُّ بالعنوانِ لا تُتركُ صامتةً (SEC-07).
    const exceededCities = rateLimitRejection(
      c,
      await deps.limits?.citiesPerAddress?.hit(
        `partner-cities:${clientAddress(c.req.header("x-forwarded-for"))}`,
      ),
    );
    if (exceededCities !== null) return exceededCities;
    const cities = await deps.cities.listActive();
    if (!cities.ok) return c.json({ ok: false, error: "CITIES_NOT_AVAILABLE" }, 503);
    return c.json({
      ok: true,
      cities: cities.value.map((city) => ({ id: String(city.id), name: city.name })),
    });
  });

  app.post("/v1/partner/register", async (c) => {
    if (deps.panel === undefined) {
      return c.json({ ok: false, error: "PANEL_NOT_AVAILABLE" }, 503);
    }
    const declared = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > 4 * 1024) {
      return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ ok: false, error: "INVALID_BODY" }, 400);
    }
    const accessToken = bearerTokenFrom(c.req.header("authorization"));
    const registered = await registerIndependentMarketer(
      {
        accessToken,
        fullName: body.fullName,
        cityId: body.cityId,
        email: body.email,
        phone: body.phone,
        termsAccepted: body.termsAccepted,
        inviteCode: body.inviteCode,
      },
      deps.panel,
    );
    if (!registered.ok) {
      return c.json({ ok: false, error: registered.error }, REGISTER_HTTP[registered.error]);
    }
    // `WR-47`: الإكمالُ يُسجَّلُ خادميّاً بعدَ نجاحِ التسجيلِ لا بإبلاغِ المتصفّحِ،
    // ومرّةً واحدةً (التسجيلُ الثاني `ALREADY_REGISTERED` أو `created=false`).
    const campaignSource = partnerCampaignSourceOf(body.src);
    if (deps.campaign !== undefined && campaignSource !== null && registered.value.created) {
      const recorded = await deps.campaign.store.record({
        source: campaignSource,
        campaign: partnerCampaignKeyOf(body.cmp),
        stage: "register_complete",
        visitorHash: null,
      });
      if (!recorded) deps.log?.("partner_campaign.record_failed", { stage: "register_complete" });
    }
    return c.json(
      {
        ok: true,
        created: registered.value.created,
        code: registered.value.code,
        recruited: registered.value.recruited,
      },
      201,
    );
  });

  return app;
}
