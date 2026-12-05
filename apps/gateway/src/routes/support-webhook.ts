/**
 * الغرض: ويبهوكُ بوتِ الدعمِ المستقلُّ — `POST /webhook/telegram/support/hook`.
 * الحالة: منفّذ فعلياً — محادثةُ الدعمِ المباشرةُ (2026-11-16).
 * ينتمي إلى: apps/gateway/src/routes
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/server.ts
 *
 * ## لماذا مسارٌ مستقلٌّ وسرٌّ مستقلٌّ
 *
 * كمسارِ الشركاءِ (`partners-webhook.ts`): بقطعتَينِ فلا يتقاطعُ مع `/webhook/telegram/:bot`،
 * وبسرٍّ لا يشاركُه بوتٌ آخرُ (`SUPPORT_WEBHOOK_SECRET`) — تسريبُ سرٍّ واحدٍ لا يفتحُ الباقي.
 *
 * ## لماذا يُقَرُّ قبلَ المعالجةِ
 *
 * المعالجةُ تكتبُ في القاعدةِ وتراسلُ تيليجرامَ مرّتَين (المستخدمَ ثمّ الموظّفَ)؛ وتيليجرامُ يعيدُ
 * التحديثَ إن تأخّرَ الإقرارُ. فيُقَرُّ فوراً وتجري المعالجةُ بعدَه، ومنعُ التكرارِ مزدوجٌ: في
 * الذاكرةِ هنا، وفي القاعدةِ بقيدِ `(source_bot, telegram_update_id)` على الرسائلِ — فإعادةُ
 * تحديثٍ إلى نسخةٍ أخرى لا تُرسلُ الرسالةَ إلى المستخدمِ مرّتَين.
 */

import { Hono } from "hono";
import type {
  LiveChatConsole,
  StaffBotUpdate,
} from "../../../../packages/application/support/live-chat.ts";
import { pseudonymise } from "../../../../packages/infrastructure/observability/structured-log.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, tooManyRequests } from "../rate-limit/guard.ts";
import {
  MAX_WEBHOOK_BODY_BYTES,
  readBounded,
  secretsMatch,
  TELEGRAM_SECRET_HEADER,
  updateActorId,
} from "./telegram-webhook.ts";
import { createUpdateDeduplicator, type UpdateDeduplicator, updateIdOf } from "./update-dedup.ts";

/** المسارُ الثابتُ — يُسجَّلُ به `setWebhook` لبوتِ الدعمِ وحدَه. */
export const SUPPORT_WEBHOOK_PATH = "/webhook/telegram/support/hook";

export interface SupportWebhookDependencies {
  readonly webhookSecret: string;
  readonly console: Pick<LiveChatConsole, "handleStaffUpdate">;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
  readonly dedup?: UpdateDeduplicator;
  readonly rateLimits?: {
    readonly probes?: RateLimiter;
    readonly users?: RateLimiter;
  };
  /** للاختبارات: تُنتظَرُ المعالجةُ قبلَ الردِّ. */
  readonly awaitProcessing?: boolean;
}

export function createSupportWebhookRoutes(deps: SupportWebhookDependencies): Hono {
  const dedup = deps.dedup ?? createUpdateDeduplicator();
  const app = new Hono();

  app.post(SUPPORT_WEBHOOK_PATH, async (c) => {
    const address = clientAddress(c.req.header("x-forwarded-for"));
    const provided = c.req.header(TELEGRAM_SECRET_HEADER) ?? "";
    if (!secretsMatch(provided, deps.webhookSecret)) {
      const probe = await deps.rateLimits?.probes?.hit(`probe:support:${address}`);
      deps.log?.("telegram.webhook.secret_mismatch", {
        bot: "support",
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
      const decision = await deps.rateLimits.users.hit(`user:support:${actorId}`);
      if (!decision.allowed) {
        deps.log?.("telegram.webhook.user_rate_limited", {
          bot: "support",
          actor: pseudonymise(actorId),
        });
        return tooManyRequests(c, decision.resetSeconds);
      }
    }

    const updateId = updateIdOf(update);
    if (updateId !== null && !dedup.admit("support", updateId)) {
      return c.json({ ok: true, duplicate: true }, 200);
    }

    const processing = deps.console
      .handleStaffUpdate(update as StaffBotUpdate)
      .catch((cause: unknown) => {
        deps.log?.("support_chat.update_failed", {
          detail: cause instanceof Error ? cause.message : String(cause),
          ...(actorId === null ? {} : { actor: pseudonymise(actorId) }),
        });
      });
    if (deps.awaitProcessing === true) await processing;
    return c.json({ ok: true }, 200);
  });

  return app;
}
