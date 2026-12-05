/**
 * الغرض: WR-65 (ADR 0327) — «اطلب من دائرتي أولًا» (المرحلة 1A · PR 4 · الشاشة 06).
 *   حالتا استخدامٍ رقيقتانِ فوقَ دالّتينِ في القاعدة:
 *   - `readCircleFirstAvailability`: العدُّ الحيُّ الصادقُ لسائقي دوائرِ الراكبِ المتاحينَ الآن.
 *   - `openCirclePriority`: فتحُ الجولة 0 لطلبٍ أُنشئَ للتوِّ بالخيار، مدّةَ 20 ثانيةً ثابتة.
 *
 * ## لماذا لا يحسبُ العميلُ شيئًا
 *   المهلةُ والأهليّةُ والعددُ كلُّها في القاعدة (`circle_first_drivers` واحدةٌ للعدِّ والفتح)،
 *   فلا يستطيعُ عميلٌ أن يطيلَ نافذةً ولا أن يعرضَ عددًا غيرَ ما سيصلُه العرض. والقيمةُ
 *   `CIRCLE_PRIORITY_WINDOW_SECONDS` هنا مرآةٌ للعرضِ وحدَه ويحرسُ تطابقَها اختبار.
 *
 * ## Fail-Closed في الاتّجاهِ الآمن
 *   تعذّرَ فتحُ الجولة 0؟ يمضي الطلبُ إلى السوقِ العامِّ فورًا: الأولويّةُ تفضيلٌ لا شرطُ خدمة،
 *   فلا يُترَكُ راكبٌ بلا بحثٍ بسببِ عطلٍ فيها. وتعذّرَ العدّ؟ يُخفى الخيارُ لا يُعرَضُ برقمٍ مُختلَق.
 *
 * الحالة: منفّذ — 2026-11-30.
 * ينتمي إلى: packages/application/network
 * يستخدمه: apps/gateway/src/routes/trust-network.ts و apps/gateway/src/index.ts.
 */

import { isServiceKind, type ServiceKind } from "../../domain/quote/service-offer.ts";
import { err, ok, type Result } from "../../shared/result/index.ts";

/** نافذةُ الأولويّةِ الثابتة — تطابقُ `interval '20 seconds'` في `open_circle_priority_round`. */
export const CIRCLE_PRIORITY_WINDOW_SECONDS = 20;

/**
 * متى تُطلِقُ البوّابةُ الجولةَ العامّةَ بعدَ فتحِ الجولة 0: نهايةُ النافذةِ ونصفُ ثانيةٍ هامشًا كي
 * يرى `open_offer_round` أنَّ `circle_priority_until` مضى؛ والعاملُ الدوريُّ أرضيّةٌ إن فاتَ المؤقِّت.
 */
export const CIRCLE_PRIORITY_HANDOFF_MS = CIRCLE_PRIORITY_WINDOW_SECONDS * 1000 + 500;

export interface CircleFirstAvailability {
  /** عددُ الدوائرِ التي يملكُها الراكب؛ صفرٌ ⇒ لا يُعرَضُ الخيار. */
  readonly circles: number;
  /** سائقو الدوائرِ المؤهّلونَ الآنَ لهذه الخدمة — من سيصلُهم العرضُ لو طلبَ الآن. */
  readonly available: number;
  readonly windowSeconds: number;
}

export interface CirclePriorityOutcome {
  readonly opened: boolean;
  readonly offers: number;
}

export interface CircleFirstStoreFailure {
  readonly code: "CIRCLE_FIRST_STORE_FAILED";
}

export interface CircleFirstStore {
  availability(
    userId: string,
    service: ServiceKind,
  ): Promise<Result<CircleFirstAvailability, CircleFirstStoreFailure>>;
  openPriorityRound(
    orderId: string,
  ): Promise<Result<CirclePriorityOutcome, CircleFirstStoreFailure>>;
}

export type CircleFirstPublicError = "INVALID_SERVICE" | "NETWORK_STORE_NOT_AVAILABLE";

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** يقرأُ جوابَ القاعدةِ بصرامة: شكلٌ غيرُ متوقَّعٍ إخفاقٌ لا أصفار. */
export function parseCircleFirstAvailability(raw: unknown): CircleFirstAvailability | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const circles = count(r.circles);
  const available = count(r.available);
  if (circles === null || available === null) return null;
  if (r.windowSeconds !== CIRCLE_PRIORITY_WINDOW_SECONDS) return null;
  return { circles, available, windowSeconds: CIRCLE_PRIORITY_WINDOW_SECONDS };
}

export function parseCirclePriorityOutcome(raw: unknown): CirclePriorityOutcome | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.ok !== true || typeof r.opened !== "boolean") return null;
  const offers = count(r.offers);
  if (offers === null || (r.opened && offers === 0)) return null;
  return { opened: r.opened, offers };
}

export async function readCircleFirstAvailability(
  store: CircleFirstStore,
  userId: string,
  service: string | undefined,
): Promise<Result<CircleFirstAvailability, CircleFirstPublicError>> {
  if (service === undefined || !isServiceKind(service)) return err("INVALID_SERVICE");
  const result = await store.availability(userId, service);
  return result.ok ? ok(result.value) : err("NETWORK_STORE_NOT_AVAILABLE");
}

/**
 * الجولة 0 لطلبٍ أُنشئَ للتوِّ بالخيار. النتيجةُ لا تُوقفُ شيئًا: `opened = false` أو إخفاقٌ
 * كلاهما «امضِ إلى السوقِ العامّ الآن»، و`opened = true` يعني «أعِد المحاولةَ بعدَ النافذة».
 */
export async function openCirclePriority(
  store: CircleFirstStore,
  orderId: string,
  log?: (message: string, meta: Record<string, unknown>) => void,
): Promise<CirclePriorityOutcome> {
  const result = await store.openPriorityRound(orderId);
  if (!result.ok) {
    log?.("circle_first.open_failed", { orderId });
    return { opened: false, offers: 0 };
  }
  log?.("circle_first.round_zero", {
    orderId,
    opened: result.value.opened,
    offers: result.value.offers,
  });
  return result.value;
}
