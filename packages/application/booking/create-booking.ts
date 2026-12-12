/**
 * الغرض: حالةُ استخدامِ إنشاءِ الحجزِ — تحقُّقٌ من المدخلِ ثمَّ نداءٌ ذرّيٌّ واحدٌ
 *   للمنفذِ يحملُ التوفّرَ ومنعَ التداخلِ ومفتاحَ لا-التكرارِ (البند `WR-90`).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/application/booking
 * يُستخدم من: اختباراتِ التطبيقِ والتكافؤِ اليومَ، ومسارِ الحجزِ حينَ يُركَّب.
 * ملاحظات مستقبلية: لا تُنسَخُ قواعدُ التداخلِ ولا التوفّرِ ههنا؛ هيَ في القاعدةِ
 *   وفي البديلِ المرجعيِّ، وهذا الملفُّ يرفضُ المدخلَ المشوَّهَ وحدَه.
 */

import type { BookingFailure } from "../../domain/booking/booking-lifecycle.ts";
import {
  makeBookingWindow,
  normalizeIdempotencyKey,
  normalizeResourceRef,
} from "../../domain/booking/booking-lifecycle.ts";
import { err, type Result } from "../../shared/result/index.ts";
import type { BookingRepository, CreateBookingCommand, CreateBookingOutcome } from "./ports.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createBooking(
  repository: BookingRepository,
  input: CreateBookingCommand,
): Promise<Result<CreateBookingOutcome, BookingFailure>> {
  if (!UUID_RE.test(input.cityId)) {
    return err({ code: "INVALID_REQUEST", detail: "city_id" });
  }

  const resource = normalizeResourceRef(input.resourceRef);
  if (!resource.ok) return resource;

  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey.ok) return idempotencyKey;

  const window = makeBookingWindow(input.startsAt, input.endsAt);
  if (!window.ok) return window;

  return repository.create({
    cityId: input.cityId,
    resourceRef: resource.value,
    startsAt: window.value.startsAt,
    endsAt: window.value.endsAt,
    idempotencyKey: idempotencyKey.value,
  });
}
