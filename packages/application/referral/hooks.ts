/**
 * الغرض: خطّافاتُ منظومةِ الإحالاتِ في مساراتِها القائمةِ — تسجيلُ الراكبِ والسائقِ
 *   (التطبيقُ المصغَّرُ وحوارُ البوتِ معاً)، اكتمالُ الطلبِ عندَ السائقِ، وبدءُ
 *   الرابطِ العميقِ في البوتَينِ والميني‌آبِ. الخطّافُ **أفضلُ جهدٍ**: لا يُفشِلُ
 *   التسجيلَ ولا اكتمالَ الطلبَ ولا دخولَ البوتَ مهما أخفقَ، لأنَّ الإحالةَ عائدٌ
 *   تسويقيٌّ لا شرطُ استخدامٍ — ويُسجَّلُ إخفاقُهُ في السجلِّ ليُرىَ لا ليُخفى.
 *   والمصدرُ الموثوقُ واحدٌ: دوالُّ القاعدةِ (`ports.ts`).
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: packages/application/referral
 * يُتوقع أن يستخدمه لاحقاً: `packages/application/identity/onboard-{rider,driver}.ts` ·
 *   `packages/application/bots/{rider,driver}-dialog.ts` ·
 *   `packages/application/driver/driver-job.ts` · `packages/application/bots/miniapp-surface.ts` ·
 *   `apps/gateway/src/routes/session-telegram.ts`
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import type { ReferralChannel, ReferralKind, ReferralStore } from "./ports.ts";

export interface ReferralHookDeps {
  readonly referrals?: ReferralStore | undefined;
  readonly log?: ((message: string, meta: Record<string, unknown>) => void) | undefined;
}

export type ReferralHookFailure = "HOOK_DISABLED" | "STORE_ERROR";

/**
 * تثبيتُ الإسنادِ بعدَ نجاحِ التسجيلِ — المرّةُ الواحدةُ التي تُقرأُ فيها لمسةُ
 * الإحالةِ الأولى فتُثبَّتَ (First-Touch). لا يُنادى إلا بعدَ نجاحِ التسجيلِ،
 * وسباقُهُ يحسمُهُ قيدُ التفرّدِ في القاعدةِ.
 */
export async function bindReferralAfterRegistration(
  telegramUserId: string,
  kind: ReferralKind,
  source: ReferralChannel,
  deps: ReferralHookDeps,
): Promise<Result<boolean, ReferralHookFailure>> {
  if (deps.referrals === undefined) return err("HOOK_DISABLED");
  try {
    const bound = await deps.referrals.bindUser({
      telegramId: telegramUserId,
      kind,
      source,
      campaignKey: null,
    });
    if (!bound.ok) {
      deps.log?.("referral.bind_store_failed", { kind, reason: bound.error });
      return err("STORE_ERROR");
    }
    const value = bound.value;
    if (!value.bound) {
      // الأسبابُ الثلاثةُ الأولى سلوكٌ طبيعيٌّ لا عطلٌ (لا إسنادَ ثانياً ولا ذاتياً
      // ولا لمسةً سابقةً) — تُسجَّلُ لرصدِ التسرُّبِ لا للحجزِ.
      deps.log?.("referral.bind_skipped", { kind, reason: value.reason });
      return ok(false);
    }
    deps.log?.("referral.bind_recorded", { kind, source });
    return ok(true);
  } catch (cause) {
    deps.log?.("referral.bind_hook_failed", { kind, detail: String(cause) });
    return err("STORE_ERROR");
  }
}

/**
 * تزويدُ السائقِ برابطِ إحالتِهِ فورَ تسجيلِهِ — يُنادى بعدَ نجاحِ التسجيلِ لا معه،
 * فلا يزاحمُ معاملتَه. Idempotent: تكرارُهُ لا يُنشئُ سجلاً ثانياً.
 */
export async function ensureDriverMarketerAfterRegistration(
  driverId: string,
  deps: ReferralHookDeps,
): Promise<Result<boolean, ReferralHookFailure>> {
  if (deps.referrals === undefined) return err("HOOK_DISABLED");
  try {
    const provisioned = await deps.referrals.ensureDriverMarketer(driverId);
    if (!provisioned.ok) {
      deps.log?.("referral.driver_marketer_failed", { reason: provisioned.error });
      return err("STORE_ERROR");
    }
    deps.log?.("referral.driver_marketer_ready", {
      created: provisioned.value.created,
      hasCode: provisioned.value.code !== null,
    });
    return ok(true);
  } catch (cause) {
    deps.log?.("referral.driver_marketer_hook_failed", { detail: String(cause) });
    return err("STORE_ERROR");
  }
}

/**
 * احتسابُ طلبٍ اكتملَ فعلاً — يُنادى بعدَ نجاحِ اكتمالِ الطلبِ عندَ السائقِ. الطلبُ
 * الواحدُ يُثبَتُ لكلِّ إسنادٍ مرّةً واحدةً (قيدُ الإثباتِ)، فتكرارُ النداءِ أو
 * تزامنُهُ بلا أثرٍ.
 */
export async function recordCompletedOrderForReferrals(
  orderId: string,
  deps: ReferralHookDeps,
): Promise<Result<boolean, ReferralHookFailure>> {
  if (deps.referrals === undefined) return err("HOOK_DISABLED");
  try {
    const recorded = await deps.referrals.recordCompletedOrder(orderId);
    if (!recorded.ok) {
      // الطلبُ غيرُ المكتملِ ليسَ عطلَ تخزينٍ: يُحصىِ بلا استحقاقٍ لا غيرُ.
      deps.log?.("referral.order_record_failed", { orderId, reason: recorded.error });
      return err("STORE_ERROR");
    }
    return ok(true);
  } catch (cause) {
    deps.log?.("referral.order_hook_failed", { orderId, detail: String(cause) });
    return err("STORE_ERROR");
  }
}

/**
 * بدءُ رابطٍ عميقٍ — `/start ref_CODE` في البوتِ أو `startapp` في الميني‌آبِ. لمسةُ
 * الإحالةِ الأولى تُخزَّنُ في القاعدةِ فوراً لا في المتصفحِ، فلا يضيعَ الكودُ بينَ
 * الدومينِ والبوتِ والميني‌آبِ. تكرارُ الفتحِ في اليومِ الواحدِ يُكرَّرُ بلا صفٍّ
 * جديدٍ (كما تُرى في الدالّةِ).
 */
export async function recordReferralStart(
  input: {
    readonly telegramUserId: string;
    readonly code: string;
    readonly channel: ReferralChannel;
  },
  deps: ReferralHookDeps,
): Promise<Result<boolean, ReferralHookFailure>> {
  if (deps.referrals === undefined) return err("HOOK_DISABLED");
  try {
    const started = await deps.referrals.recordStart({
      telegramId: input.telegramUserId,
      code: input.code,
      channel: input.channel,
      campaignKey: null,
    });
    if (!started.ok) {
      // الكودُ المعطَّلُ أو المسوّقُ الموقوفُ: رفضٌ متوقَّعٌ لا عطلُ تخزينٍ.
      deps.log?.("referral.start_rejected", { channel: input.channel, reason: started.error });
      return ok(false);
    }
    deps.log?.("referral.start_recorded", { channel: input.channel });
    return ok(true);
  } catch (cause) {
    deps.log?.("referral.start_hook_failed", { channel: input.channel, detail: String(cause) });
    return err("STORE_ERROR");
  }
}
