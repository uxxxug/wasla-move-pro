/**
 * الغرض: حالةُ استخدامِ انتقالِ الحجزِ — قراءةٌ تُعطي رمزَ رفضٍ مفهومًا، ثمَّ
 *   انتقالٌ ذرّيٌّ في المنفذِ هوَ الحكمُ النهائيُّ (البند `WR-90` · `ADR 0342`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/application/booking
 * يُستخدم من: اختباراتِ التطبيقِ والتكافؤِ اليومَ، ومسارِ إدارةِ الحجزِ حينَ يُركَّب.
 * ملاحظات مستقبلية: `changed: false` ليست فشلاً: إعادةُ الطلبِ نفسِه جوابٌ صحيحٌ
 *   ومُطابِق، ولا تُكتَبُ كتابةٌ ثانية.
 */

import type { BookingFailure } from "../../domain/booking/booking-lifecycle.ts";
import {
  isBookingStatus,
  transitionBookingStatus,
} from "../../domain/booking/booking-lifecycle.ts";
import { err, type Result } from "../../shared/result/index.ts";
import type { BookingRepository, TransitionBookingOutcome } from "./ports.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function transitionBooking(
  repository: BookingRepository,
  input: { readonly bookingId: string; readonly to: unknown },
): Promise<Result<TransitionBookingOutcome, BookingFailure>> {
  if (!UUID_RE.test(input.bookingId)) {
    return err({ code: "INVALID_REQUEST", detail: "booking_id" });
  }
  if (!isBookingStatus(input.to)) {
    return err({ code: "INVALID_REQUEST", detail: "status" });
  }
  if (input.to === "requested") {
    return err({ code: "ILLEGAL_TRANSITION", detail: "requested" });
  }

  const current = await repository.findById(input.bookingId);
  if (!current.ok) return current;
  if (current.value === null) return err({ code: "BOOKING_NOT_FOUND" });
  // WR-97: المنتهي يُجابُ بسببِه كما في `transition_booking` — لا «انتقالٌ غيرُ قانونيّ» مُبهَم.
  if (current.value.status === "expired") return err({ code: "HOLD_EXPIRED" });

  const verdict = transitionBookingStatus(current.value, input.to);
  if (!verdict.ok) return verdict;
  if (!verdict.value.changed) {
    return { ok: true, value: { booking: current.value, changed: false } };
  }

  return repository.transition(input.bookingId, input.to);
}
