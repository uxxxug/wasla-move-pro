/**
 * الغرض: محوّلُ PostgreSQL لكنسِ مهلةِ الحجزِ المعلَّق — نداءٌ واحدٌ لـ`expire_booking_holds`
 *   الذرّيّة (`for update skip locked`) لا قراءةٌ ثمَّ كتابة (البند `WR-97`).
 * الحالة: منفَّذ فعلياً ومُختبَرٌ على قاعدةٍ حقيقيّة.
 * ينتمي إلى: packages/infrastructure/booking
 * يُستخدم من: `apps/workers/src/container.ts`.
 * ملاحظات مستقبلية: لا منطقَ ههنا؛ الحكمُ كلُّه في الدالّة.
 */

import type { BookingHoldExpiryRpcPort } from "../../application/booking/hold-expiry.ts";
import { guard, readEnvelope, type Sql } from "../db/client.ts";

export function createBookingHoldExpiryRpc(sql: Sql): BookingHoldExpiryRpcPort {
  return {
    expireLapsed: (limit: number) =>
      guard("rpc.expire_booking_holds", async (): Promise<number> => {
        const rows = await sql<{ result: unknown }[]>`
          select expire_booking_holds(${limit}::integer) as result`;
        const envelope = readEnvelope(rows[0]?.result);
        if (envelope === null) throw new Error("ردّ expire_booking_holds غير مفهوم");
        if (!envelope.ok) throw new Error(envelope.error ?? "UNKNOWN");
        return Number((envelope as { expired_bookings?: unknown }).expired_bookings ?? 0);
      }),
  };
}
