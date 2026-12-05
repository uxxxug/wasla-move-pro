/**
 * الغرض: نداءاتُ مَهمّةِ السائقِ النشطةِ — قراءةٌ وثلاثةُ أفعالٍ، كلُّ فعلٍ
 *   مسارُه (البند `F3-03` · `SD-05`).
 * الحالة: منفَّذٌ فعليّاً — البند `F3-03`.
 * ينتمي إلى: apps/miniapp/src/surfaces/driver/job
 * يُستخدم من: `JobScreen.tsx`
 * يُتوقع أن يستخدمه لاحقاً: `SD-06` — نداءُ الأرباحِ يُضافُ في ملفِّه لا ههنا.
 * الحاكم: docs/adr/0118-a-phase-is-a-human-stamp-not-a-distance-inference.md
 *
 * ## لِمَ لا إعادةَ محاولةٍ تلقائيّةً لأيِّ فعلٍ ههنا
 *
 * الثلاثةُ **تكتبُ**: إعادةُ ختمِ وصولٍ بعدَ انقطاعِ شبكةٍ قد تكونُ إعادةً لفعلٍ
 * نجحَ ولم يصلْ جوابُه، فيرى السائقُ `ALREADY_ARRIVED` عطلاً وهوَ نجاحٌ سبقَ.
 * فالإعادةُ **قراءةُ الحالِ من القاعدةِ** بزرٍّ يفهمُه الإنسانُ، لا نداءٌ ثانٍ
 * لكاتبٍ.
 *
 * ## وما لا تفعلُه هذه النداءاتُ عن قصدٍ — (`ح-5`)
 *
 *   ــ **لا تُطوِّلُ مهلةً ولا تُقصِّرُها**: مهلةُ `apiFetch` واحدةٌ للسطحِ كلِّه.
 *   ــ **لا تُخزِّنُ مَهمّةً محلّيّاً**: مَهمّةٌ مخزَّنةٌ تُريكَ طَوراً مضى.
 *   ــ **لا تُرسِلُ موضعاً**: بثُّ الموضعِ بندٌ آخرُ (`F3-04`)، ولا طَورَ من قُربٍ.
 */

import { apiFetch } from "../../../api/client.ts";
import type { SosSurfaceResponse, SosTriggerResponse } from "../../rider/sos/sos-contract.ts";
import { publishLocationBroadcastPolicy } from "../location/broadcast-api.ts";
import type {
  DriverActiveJobResponse,
  DriverCannotCompleteResponse,
  DriverJobAbortedResponse,
  DriverJobArrivedResponse,
  DriverJobCompletedResponse,
  DriverJobStartedResponse,
} from "./job-contract.ts";
import { createSingleFlight } from "./single-flight.ts";

export type { SosSurfaceResponse } from "../../rider/sos/sos-contract.ts";
export type * from "./job-contract.ts";

async function fetchDriverActiveJob(): Promise<DriverActiveJobResponse> {
  return apiFetch<DriverActiveJobResponse>("/v1/driver/job", { method: "GET" });
}

// وقد صارَت هذه القراءةُ تنشُرُ سياسةَ النبضةِ (`F3-04`) **زيادةً** (`ح-8`):
// من قرأَ مَهمّتَه فقد قرأَ سياستَه معاً، فلا مسارَ سياسةٍ ثانياً ولا رحلتَينِ
// في دورةٍ. **وحمولةٌ بلا كتلةٍ لا تُكتَبُ سياسةً مُخترَعةً**: المخزنُ يبقى
// على ما كانَ والباثُّ يقرأُ غياباً فيسكنُ.
function publishPolicyOf(response: DriverActiveJobResponse): void {
  if (response.location_broadcast !== undefined && response.location_broadcast !== null) {
    publishLocationBroadcastPolicy(response.location_broadcast);
  }
}

/**
 * `WR-61` — قراءةُ المَهمّةِ تتشاركُها شاشةُ المَهمّةِ وباثُّ الموقعِ والجذرُ وبوّابةُ
 * الموافقة: نداءٌ واحدٌ في الطريقِ (`single-flight`)، وطلبُ تحديثٍ أثناءَه يُنفِّذُ
 * نداءً لاحقاً واحداً (`dirty`)، وجوابٌ أقدمُ لا يُنشَرُ فوقَ أحدث. انظر `single-flight.ts`.
 */
let driverJobFlight = createSingleFlight(fetchDriverActiveJob, publishPolicyOf);

/** قراءةٌ تنضمُّ إلى نداءٍ جارٍ إن وُجد — للتركيبِ والتحديثِ الدوريِّ القائم. */
export function readDriverActiveJob(): Promise<DriverActiveJobResponse> {
  return driverJobFlight.read();
}

/**
 * قراءةٌ **بعدَ كتابةٍ** (توافرٌ · وصولٌ · بدءٌ · إنهاءٌ · قطعٌ): حالٌ أحدثُ من
 * لحظةِ الطلبِ، فتُنشَرُ السياسةُ الجديدةُ فوراً بلا انتظارِ عشرِ نبضات.
 */
export function refreshDriverActiveJob(): Promise<DriverActiveJobResponse> {
  return driverJobFlight.refresh();
}

/** للاختبارِ وحدَه: نداءٌ نظيفٌ بلا أثرٍ من اختبارٍ سابق. */
export function resetDriverJobFlightForTests(): void {
  driverJobFlight = createSingleFlight(fetchDriverActiveJob, publishPolicyOf);
}

export function markDriverArrived(orderId: string): Promise<DriverJobArrivedResponse> {
  return apiFetch<DriverJobArrivedResponse>(`/v1/driver/job/${orderId}/arrived`, {
    method: "POST",
  });
}

export function startDriverRide(orderId: string): Promise<DriverJobStartedResponse> {
  return apiFetch<DriverJobStartedResponse>(`/v1/driver/job/${orderId}/start`, {
    method: "POST",
  });
}

export function completeDriverRide(orderId: string): Promise<DriverJobCompletedResponse> {
  return apiFetch<DriverJobCompletedResponse>(`/v1/driver/job/${orderId}/complete`, {
    method: "POST",
  });
}

/**
 * (WR-31) «قطعتُ الرحلةَ» — قطعٌ قبلَ الوصولِ لا إنهاءٌ: الطلبُ يصيرُ `cancelled`
 * والسائقُ يعودُ متاحاً. والسببُ نصٌّ اختياريٌّ يُقيَّدُ في السجلِّ، والحدَّ
 * يُحكِمُه الكاتبُ (`REASON_TOO_LONG`) لا العميلُ. ولا إعادةَ محاولةٍ آليّةً:
 * إعادةُ قطعٍ بعدَ انقطاعِ شبكةٍ قد تكونُ إعادةً لفعلٍ نجحَ ولم يصلْ جوابُه.
 */
export function abortDriverRide(
  orderId: string,
  reason: string | null,
): Promise<DriverJobAbortedResponse> {
  return apiFetch<DriverJobAbortedResponse>(`/v1/driver/job/${orderId}/abort`, {
    method: "POST",
    body: { reason },
  });
}

/**
 * فعلُ «تعذّرَ الإكمالُ» (`PD-020` · `ADR 0159`) — بلاغُ سلامةٍ **بحكمِ المَهمّةِ**:
 * المعرّفُ في المسارِ من جوابِ القاعدةِ لا من ذاكرةِ شاشةٍ، والرفضُ يصلُ جواباً
 * 200 لا عطلاً، فلا إعادةَ محاولةٍ آليّةً له.
 */
export function reportDriverCannotComplete(orderId: string): Promise<DriverCannotCompleteResponse> {
  return apiFetch<DriverCannotCompleteResponse>(`/v1/driver/job/${orderId}/cannot-complete`, {
    method: "POST",
  });
}

/**
 * قراءةُ سردِ بلاغِ السائقِ (`PD-020`) — الحاكمُ واحدٌ بسؤالِهِ واحدٍ، والدورُ
 * **مُركّبٌ خادميّاً** يُنشرُ حُكمًا لا يُقاسُ من الجهازِ. والنصوصُ الجاهزةُ
 * في القواميسِ تنطقُ بلسانِ السائقِ (`driver.job.cannotComplete.*`) لا بلسانِ
 * الراكبِ.
 */
export function readDriverSafetyNarrative(): Promise<SosSurfaceResponse> {
  return apiFetch<SosSurfaceResponse>("/v1/driver/safety/sos", { method: "GET" });
}

/**
 * إطلاقُ استغاثةِ السائقِ (`F12-22` · DEC-29) — نفسُ عقدِ الراكبِ لا نسخةٌ
 * ثانيةٌ (القاعدةُ 0.6). الدورُ مُركَّبٌ خادميّاً في `trigger_sos` (لا في الطلبِ).
 */
export function triggerDriverSos(): Promise<SosTriggerResponse> {
  return apiFetch<SosTriggerResponse>("/v1/driver/safety/sos", { method: "POST" });
}
