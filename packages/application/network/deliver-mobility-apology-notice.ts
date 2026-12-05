/**
 * الغرض: إخطارُ مالكِ رحلةِ الدائرةِ المتكرّرةِ فورًا حينَ يعتذرُ السائقُ اعتذارًا طارئًا عن يومٍ
 *   (`WR-67` · ADR 0329).
 * الحالة: منفّذ فعلياً — 2026-12-01.
 * ينتمي إلى: application/network
 * يُستخدم من: `apps/workers/src/container.ts` (معالجُ النوعِ `mobility_driver_apology`).
 *
 * الصفُّ يودعُه مُطلِّقُ `mobility_apology_notice` لحظةَ انتقالِ اليومِ إلى `HANDED_OFF_TO_MOVE`،
 * وحمولتُه `day_id` وحدَه. والمُطالِبُ يُرفِقُ **حيًّا**: `chat_id` و`language` و`recipient_role`
 * للمالك، واسمَ الجدولِ `label`، وحالَ اليومِ `day_state`. فالمعالجُ:
 *   - يطوي ما لم يعد اليومُ فيه مُسلَّمًا إلى Wasla Move (المالكُ تصرّفَ أو أُغلِقَ اليوم) بسببِ
 *     `TELEGRAM_DELIVERY_NOT_REQUIRED`؛
 *   - ويطوي غيابَ المحادثةِ بـ`TELEGRAM_DELIVERY_UNAVAILABLE`؛
 *   - وإلّا يرسلُ «اعتذرَ السائقُ عن «…» اليوم» بزرٍّ يفتحُ «شبكتي» حيثُ البديلُ الفوريّ.
 * **لا سببَ للاعتذارِ** في التنبيهِ (الخادمُ لا يحفظُ نصًّا حرًّا له)، ولا اسمَ سائقٍ، ولا معرّفَ
 * تيليجرام في السجلّ. ورتبتُه مرتفعةٌ تحتَ الاستغاثة: لا يسبقُها ولا يكتمُها.
 */
import { t } from "../../shared/i18n/index.ts";
import { miniAppUrl } from "../../shared/miniapp-link/index.ts";
import { ok } from "../../shared/result/index.ts";
import type { Keyboard } from "../bots/types.ts";
import type { NotificationHandler } from "../notification/deliver-notification.ts";

export interface ApologyNoticeSender {
  sendReturningId(chatId: string, text: string, keyboard: Keyboard | null): Promise<string | null>;
}

export interface MobilityApologyNoticeDeps {
  /** بوتُ الراكبِ لمالكٍ راكب، وبوتُ السائقِ لمالكٍ سائق. */
  readonly riderSender: ApologyNoticeSender;
  readonly driverSender: ApologyNoticeSender;
  readonly miniAppUrl: string | null;
  readonly log?: (event: string, meta: Record<string, unknown>) => void;
}

/** أطولُ اسمِ جدولٍ يُعرَضُ في التنبيه — صورةُ حدِّ الخادم (`mobility_routines.label`). */
const LABEL_MAX = 60;

export function mobilityApologyText(label: string | null, language: string): string {
  const tr = t(language);
  const clean = label === null ? "" : label.trim().slice(0, LABEL_MAX);
  return clean === ""
    ? tr("mobility.driver_apology_notice_unnamed")
    : tr("mobility.driver_apology_notice", { label: clean });
}

/** زرٌّ يفتحُ «شبكتي» في سطحِ المالك — حيثُ بطاقةُ البديلِ الفوريّ. */
export function mobilityApologyKeyboard(
  base: string | null,
  role: "rider" | "driver",
  language: string,
): Keyboard | null {
  if (base === null) return null;
  try {
    const url =
      role === "rider"
        ? miniAppUrl(base, { audience: "rider", screen: "favorites" })
        : miniAppUrl(base, { audience: "driver", screen: "clients" });
    return {
      kind: "inline",
      rows: [[{ label: t(language)("mobility.driver_apology_open_button"), webAppUrl: url }]],
    };
  } catch {
    return null;
  }
}

export function createMobilityApologyNoticeHandler(
  deps: MobilityApologyNoticeDeps,
): NotificationHandler {
  return async (delivery) => {
    const dayId = delivery.payload.day_id;
    if (typeof dayId !== "string" || dayId === "") {
      deps.log?.("mobility_apology_notice.payload_invalid", { delivery_id: delivery.deliveryId });
      return ok({ abandon: true, messageId: null, failure: null });
    }
    const meta = { day_id: dayId, delivery_id: delivery.deliveryId };
    if (delivery.payload.day_state !== "HANDED_OFF_TO_MOVE") {
      deps.log?.("mobility_apology_notice.not_required", meta);
      return ok({
        abandon: false,
        messageId: null,
        failure: null,
        undeliverable: true,
        undeliverableReason: "TELEGRAM_DELIVERY_NOT_REQUIRED",
      });
    }
    const chatId = delivery.payload.chat_id;
    const role = delivery.payload.recipient_role;
    if (typeof chatId !== "string" || chatId === "" || (role !== "rider" && role !== "driver")) {
      deps.log?.("mobility_apology_notice.undeliverable", meta);
      return ok({
        abandon: false,
        messageId: null,
        failure: null,
        undeliverable: true,
        undeliverableReason: "TELEGRAM_DELIVERY_UNAVAILABLE",
      });
    }
    const language =
      typeof delivery.payload.language === "string" && delivery.payload.language !== ""
        ? delivery.payload.language
        : "ar";
    const label = typeof delivery.payload.label === "string" ? delivery.payload.label : null;
    const sender = role === "rider" ? deps.riderSender : deps.driverSender;
    deps.log?.("mobility_apology_notice.attempted", {
      ...meta,
      recipient_role: role,
      attempt: delivery.attempts,
    });
    let messageId: string | null = null;
    let failure: string | null = null;
    try {
      messageId = await sender.sendReturningId(
        chatId,
        mobilityApologyText(label, language),
        mobilityApologyKeyboard(deps.miniAppUrl, role, language),
      );
      if (messageId === null) failure = "TELEGRAM_REJECTED";
    } catch (thrown) {
      failure = thrown instanceof Error ? thrown.name : "unknown";
    }
    if (messageId !== null) {
      deps.log?.("mobility_apology_notice.accepted", { ...meta, attempt: delivery.attempts });
      return ok({ abandon: false, messageId, failure: null });
    }
    const failed = {
      ...meta,
      attempt: delivery.attempts,
      max_attempts: delivery.maxAttempts,
      error: failure,
    };
    if (delivery.attempts >= delivery.maxAttempts) {
      deps.log?.("mobility_apology_notice.final_failure", failed);
    } else deps.log?.("mobility_apology_notice.send_failed", failed);
    return ok({ abandon: false, messageId: null, failure });
  };
}
