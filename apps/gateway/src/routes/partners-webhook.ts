/**
 * الغرض: ويبهوكُ بوتِ «شركاء وصلة» المستقلُّ — `POST /webhook/telegram/partners/hook`.
 * الحالة: منفّذ فعلياً — `WR-46` · `ADR 0309`.
 * ينتمي إلى: apps/gateway/src/routes
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/server.ts
 *
 * ## لماذا مسارٌ مستقلٌّ لا ثالثُ `:bot`
 *
 * مسارُ البوتَينِ (`/webhook/telegram/:bot`) يحملُ سرّاً مشتركاً وإيداعاً صامداً ودرينراً يوجّهُ
 * التحديثَ إلى حوارِ السائقِ أو العميلِ. وبوتُ الشركاءِ **لا حالةَ له**: يرحّبُ ويفتحُ اللوحةَ.
 * فإدخالُه في ذلك المسارِ كان سيلمسُ نوعَ `BotKind` والطابورَ والدرينرَ — أي البوتَينِ القائمَينِ —
 * بلا حاجةٍ. فلهُ مسارٌ بقطعتَينِ لا يتقاطعُ معَ `:bot` (قطعةٌ واحدةٌ)، وسرٌّ مستقلٌّ
 * (`PARTNERS_WEBHOOK_SECRET`)، وحدُّ معدَّلٍ مستقلٌّ.
 *
 * ## لماذا الردُّ في جسمِ الإقرارِ
 *
 * تيليجرامُ يقبلُ أن يكونَ جوابُ الويبهوكِ نفسُه نداءَ طريقةٍ (`{"method":"sendMessage",…}`) —
 * [Bot API: Making requests when getting updates](https://core.telegram.org/bots/api#making-requests-when-getting-updates).
 * فلا نداءَ خارجيَّ داخلَ الطلبِ، ولا رمزَ يُستعملُ في مسارِ الطلبِ أصلاً، ولا طابورَ: الجوابُ
 * سريعٌ وحتميٌّ. ومنعُ التكرارِ في الذاكرةِ كافٍ ههنا لأنَّ أسوأَ أثرِ تكرارٍ رسالةُ ترحيبٍ ثانيةٌ
 * لا أثرَ ماليٌّ ولا كتابةٌ (`ADR 0309` §٣).
 */

import { Hono } from "hono";
import { partnersBotReply } from "../../../../packages/application/bots/partners-bot.ts";
import type { PartnerCampaignStore } from "../../../../packages/application/referral/partner-campaign.ts";
import type { ReferralStore } from "../../../../packages/application/referral/ports.ts";
import type { VisitCounterStore } from "../../../../packages/application/visits/visitor-counts.ts";
import { pseudonymise } from "../../../../packages/infrastructure/observability/structured-log.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, tooManyRequests } from "../rate-limit/guard.ts";
import {
  countBotVisit,
  MAX_WEBHOOK_BODY_BYTES,
  readBounded,
  secretsMatch,
  TELEGRAM_SECRET_HEADER,
  updateActorId,
} from "./telegram-webhook.ts";
import { createUpdateDeduplicator, type UpdateDeduplicator, updateIdOf } from "./update-dedup.ts";

/** المسارُ الثابتُ — يُسجَّلُ به `setWebhook` لهذا البوتِ وحدَه. */
export const PARTNERS_WEBHOOK_PATH = "/webhook/telegram/partners/hook";

export interface PartnersWebhookDependencies {
  /** سرُّ هذا البوتِ وحدَه — لا سرُّ البوتَين. */
  readonly webhookSecret: string;
  /** عنوانُ لوحةِ الشركاءِ (`https://<miniapp>/partner`) — أو `null` فيُجابُ بلا زرٍّ. */
  readonly panelUrl: string | null;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
  /** `WR-47`: يُسجَّلُ `bot_start` حينَ يحملُ `/start` مصدرَ حملةٍ — بلا معرّفِ تيليجرام. */
  readonly campaigns?: PartnerCampaignStore;
  /** `WR-58` (ADR 0320): عدُّ زائرِ بوتِ الشركاءِ لصفحةِ الزوّار — بصمةٌ لا معرّف. */
  readonly visits?: VisitCounterStore;
  /**
   * `WR-48`: زيارةُ رابطِ استقطابِ المسوّقِ (`/start partner_CODE`) تُكتَبُ بهويّةِ المُرسِلِ
   * الموثَّقةِ (التحديثُ لا يصلُ إلا بسرِّ هذا البوتِ). كتابةٌ تحليليّةٌ Idempotent في القاعدةِ
   * (نافذةُ 24 ساعةً)، لا علاقةَ ولا مكافأةَ: التثبيتُ عندَ إنشاءِ سجلِّ الشريكِ وحدَه.
   */
  readonly referrals?: Pick<ReferralStore, "recordRecruitStart">;
  readonly dedup?: UpdateDeduplicator;
  readonly rateLimits?: {
    readonly probes?: RateLimiter;
    readonly users?: RateLimiter;
  };
}

export function createPartnersWebhookRoutes(deps: PartnersWebhookDependencies): Hono {
  const dedup = deps.dedup ?? createUpdateDeduplicator();
  const app = new Hono();

  app.post("/webhook/telegram/partners/hook", async (c) => {
    const address = clientAddress(c.req.header("x-forwarded-for"));
    const provided = c.req.header(TELEGRAM_SECRET_HEADER) ?? "";
    if (!secretsMatch(provided, deps.webhookSecret)) {
      const probe = await deps.rateLimits?.probes?.hit(`probe:partners:${address}`);
      deps.log?.("telegram.webhook.secret_mismatch", {
        bot: "partners",
        source: pseudonymise(address),
        ...(probe === undefined ? {} : { remaining: probe.remaining }),
      });
      if (probe !== undefined && !probe.allowed) return tooManyRequests(c, probe.resetSeconds);
      return c.json({ ok: false, error: "INVALID_SECRET" }, 401);
    }

    const declaredLength = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
      return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const raw = await readBounded(c.req.raw.body, MAX_WEBHOOK_BODY_BYTES);
    if (raw === null) return c.json({ ok: false, error: "PAYLOAD_TOO_LARGE" }, 413);

    let update: unknown;
    try {
      update = JSON.parse(raw);
    } catch {
      return c.json({ ok: false, error: "INVALID_JSON" }, 400);
    }
    if (typeof update !== "object" || update === null || Array.isArray(update)) {
      return c.json({ ok: false, error: "INVALID_UPDATE" }, 400);
    }

    const actorId = updateActorId(update);
    if (actorId !== null && deps.rateLimits?.users !== undefined) {
      const decision = await deps.rateLimits.users.hit(`user:partners:${actorId}`);
      if (!decision.allowed) {
        deps.log?.("telegram.webhook.user_rate_limited", {
          bot: "partners",
          actor: pseudonymise(actorId),
        });
        return tooManyRequests(c, decision.resetSeconds);
      }
    }

    const updateId = updateIdOf(update);
    if (updateId !== null && !dedup.admit("partners", updateId)) {
      return c.json({ ok: true, duplicate: true }, 200);
    }
    countBotVisit(deps.visits, "partners", actorId);

    const reply = partnersBotReply(update, { panelUrl: deps.panelUrl });
    if (reply === null) return c.json({ ok: true }, 200);
    if (reply.campaign !== null && deps.campaigns !== undefined) {
      const recorded = await deps.campaigns.record({
        source: reply.campaign.source,
        campaign: reply.campaign.campaign,
        stage: "bot_start",
        visitorHash: null,
      });
      if (!recorded) deps.log?.("partner_campaign.record_failed", { stage: "bot_start" });
    }
    let invite: string | null = null;
    if (reply.inviteCode !== null && reply.fromId !== null && deps.referrals !== undefined) {
      const visit = await deps.referrals.recordRecruitStart({
        telegramId: reply.fromId,
        code: reply.inviteCode,
        campaignKey: null,
      });
      invite = visit.ok
        ? visit.value.self
          ? "self"
          : visit.value.alreadyMarketer
            ? "already_marketer"
            : visit.value.deduplicated
              ? "deduplicated"
              : "recorded"
        : visit.error;
    }
    deps.log?.("telegram.partners.reply", {
      ...(invite === null ? {} : { invite }),
      command: reply.command,
      language: reply.language,
      ...(reply.campaign === null ? {} : { campaignSource: reply.campaign.source }),
      ...(actorId === null ? {} : { actor: pseudonymise(actorId) }),
    });
    return c.json(
      {
        method: "sendMessage",
        chat_id: reply.chatId,
        text: reply.text,
        ...(reply.replyMarkup === null ? {} : { reply_markup: reply.replyMarkup }),
      },
      200,
    );
  });

  return app;
}
