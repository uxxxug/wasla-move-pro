/**
 * الغرض: مهمّةٌ دوريّةٌ عامّةٌ تختمُ `expired` للحجوزِ المعلَّقةِ التي انقضت مهلتُها
 *   وتحرّرُ إشغالَ مواردِها (البند `WR-97`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: apps/workers/src/jobs
 * يُتوقع أن يستخدمه: apps/workers/src/container.ts (كلَّ دقيقة).
 * ملاحظات مستقبلية: لا يعتمدُ عليها الأمانُ — الحكمُ الكسولُ في القاعدة يمنعُ تأكيدَ
 *   المنقضي ولو تعطّلت؛ التفصيلُ في `packages/application/booking/hold-expiry.ts`.
 */

import type {
  BookingHoldExpiryRpcPort,
  ExpireBookingHoldsReport,
} from "../../../../packages/application/booking/hold-expiry.ts";
import { expireLapsedBookingHolds } from "../../../../packages/application/booking/hold-expiry.ts";
import type { PortFailureError } from "../../../../packages/application/ports/index.ts";
import type { Result } from "../../../../packages/shared/result/index.ts";

export async function expireBookingHolds(deps: {
  readonly rpc: BookingHoldExpiryRpcPort;
}): Promise<Result<ExpireBookingHoldsReport, PortFailureError>> {
  return expireLapsedBookingHolds(deps);
}
