/**
 * الغرض: منفذُ كنسِ مهلةِ الحجزِ المعلَّق وحالةُ استخدامِه (البند `WR-97`).
 * الحالة: منفَّذ فعلياً — يُركَّبُ في العاملِ كمهمّةٍ عامّةٍ دوريّة.
 * ينتمي إلى: packages/application/booking
 * يُستخدم من: `apps/workers/src/jobs/expire-booking-holds.ts`
 *   · `packages/infrastructure/booking/hold-expiry-rpc.ts`.
 * ملاحظات مستقبلية: مهلةٌ أقصرُ من بدايةِ الوقتِ قرارُ منتجٍ للمالك؛ عمودُ
 *   `hold_expires_at` يحملُها حينَها بلا تغييرٍ في هذا المنفذ.
 *
 * ## الكانسُ تضييقٌ لا حدّ
 *   الحكمُ «كسولٌ» في القاعدة: التأكيدُ وإعادةُ الجدولةِ والحجزُ المتداخلُ تختمُ الطلبَ
 *   المنقضيَ تحتَ القفلِ نفسِه، فلو تعطّلَ العاملُ لما أُكِّدَ طلبٌ منقضٍ ولا حَجَبَ موردًا.
 *   ووظيفةُ الكانسِ أن تظهرَ الحالةُ الصحيحةُ في القوائمِ دونَ انتظارِ نداءٍ يلمسُ الصفّ.
 */

import type { Result } from "../../shared/result/index.ts";
import type { PortFailureError } from "../ports/index.ts";

/** حدُّ الدفعة: تقنيٌّ يمنعُ عبارةً تمسُّ آلافَ الصفوفِ في نبضةٍ واحدة؛ والباقي في التالية. */
export const BOOKING_HOLD_EXPIRY_BATCH = 500;

export interface BookingHoldExpiryRpcPort {
  /** يختمُ `expired` لما انقضت مهلتُه (حتّى `limit`) ويُعيدُ العدد. */
  readonly expireLapsed: (limit: number) => Promise<Result<number, PortFailureError>>;
}

export interface ExpireBookingHoldsReport {
  readonly expired: number;
}

export async function expireLapsedBookingHolds(deps: {
  readonly rpc: BookingHoldExpiryRpcPort;
}): Promise<Result<ExpireBookingHoldsReport, PortFailureError>> {
  const result = await deps.rpc.expireLapsed(BOOKING_HOLD_EXPIRY_BATCH);
  if (!result.ok) return result;
  return { ok: true, value: { expired: result.value } };
}
