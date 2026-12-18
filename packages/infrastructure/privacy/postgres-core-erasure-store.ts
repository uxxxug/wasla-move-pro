/**
 * الغرض: محوّلُ PostgreSQL لطلباتِ المحوِ عندَ CORE (`WR-87`) — نداءٌ واحدٌ لكلٍّ من
 *   `move_core_erasure_claim` (حجزٌ بـ`for update skip locked` ومهلةِ إيجار) و`move_core_erasure_record`
 *   (`20261227100000_wr_87_core_erasure_requests.sql`). الحكمُ كلُّه داخلَ الدالّتين.
 * الحالة: منفَّذ فعلياً ومُختبَرٌ على قاعدةٍ حقيقيّة (`tests/integration/core-erasure-requests-db.test.ts`).
 * ينتمي إلى: packages/infrastructure/privacy
 * يُستخدم من: `apps/workers/src/container.ts`.
 */

import type {
  ClaimedCoreErasure,
  CoreErasureStore,
} from "../../application/privacy/core-erasure-dispatch.ts";
import { guard, type Sql } from "../db/client.ts";

function readClaimed(value: unknown): ClaimedCoreErasure[] {
  if (!Array.isArray(value)) throw new Error("ردّ move_core_erasure_claim غير مفهوم");
  return value.map((row) => {
    const o = row as Record<string, unknown>;
    if (
      typeof o.id !== "string" ||
      (o.operation !== "account_link" && o.operation !== "legacy_identity") ||
      typeof o.subject_key !== "string" ||
      (o.state !== "pending" && o.state !== "retained") ||
      typeof o.attempts !== "number"
    ) {
      throw new Error("صفُّ move_core_erasure_claim غير مفهوم");
    }
    return {
      id: o.id,
      operation: o.operation,
      subjectKey: o.subject_key,
      state: o.state,
      attempts: o.attempts,
    };
  });
}

export function createPostgresCoreErasureStore(sql: Sql): CoreErasureStore {
  return {
    claim: (limit, now, leaseSeconds) =>
      guard("rpc.move_core_erasure_claim", async () => {
        const rows = await sql<{ r: unknown }[]>`
          select move_core_erasure_claim(${limit}::integer, ${now}::timestamptz,
                                         ${leaseSeconds}::integer) as r`;
        return readClaimed(rows[0]?.r);
      }),
    record: (entry) =>
      guard("rpc.move_core_erasure_record", async () => {
        const rows = await sql<{ r: unknown }[]>`
          select move_core_erasure_record(
            ${entry.id}::uuid, ${entry.outcome}::text, ${entry.httpStatus}::integer,
            ${entry.errorCode}::text, ${entry.legacyReleased}::boolean, ${entry.erasedLinks}::integer,
            ${JSON.stringify(entry.retainedLinks)}::text::jsonb, ${entry.nextAttemptAt}::timestamptz,
            ${entry.now}::timestamptz) as r`;
        const r = rows[0]?.r as { ok?: unknown; error?: unknown } | undefined;
        if (r?.ok !== true)
          throw new Error(`move_core_erasure_record: ${String(r?.error ?? "UNKNOWN")}`);
      }),
  };
}
