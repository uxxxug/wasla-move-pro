/**
 * الغرض: تنفيذ ProviderRefundRepository على القاعدة الحقيقية عبر RPCs الذرّية
 *   (`request_provider_refund` · `record_provider_refund_outcome` ·
 *   `find_provider_refunds_by_transaction` · `list_open_provider_refunds`).
 * الحالة: منفّذ فعلياً — البند WR-84.
 * ينتمي إلى: infrastructure/financial
 * يستخدمه: apps/gateway وapps/workers.
 */

import type { ProviderRefundReasonCode } from "../../application/financial/ports.ts";
import type {
  ProviderRefundRecord,
  ProviderRefundRepository,
  ProviderRefundState,
} from "../../application/financial/provider-refunds.ts";
import { guard, readEnvelope, type Sql } from "../db/client.ts";

function toRecord(row: Record<string, unknown>): ProviderRefundRecord {
  return {
    id: String(row.id ?? row.refund_id),
    cityId: row.city_id === undefined || row.city_id === null ? null : String(row.city_id),
    paymentTransactionId: String(row.payment_transaction_id ?? ""),
    provider: String(row.provider),
    providerTransactionId: String(row.provider_transaction_id),
    providerRefundId:
      row.provider_refund_id === null || row.provider_refund_id === undefined
        ? null
        : String(row.provider_refund_id),
    amountMinor: Number(row.amount_minor),
    currency: String(row.currency),
    status: String(row.status) as ProviderRefundState,
    idempotencyKey: String(row.idempotency_key ?? ""),
    reasonCode: String(row.reason_code) as ProviderRefundReasonCode,
    attempt: Number(row.attempt),
    lastError:
      row.last_error === null || row.last_error === undefined ? null : String(row.last_error),
  };
}

function rowsOf(envelope: Record<string, unknown>, name: string): ProviderRefundRecord[] {
  const raw = envelope.refunds;
  if (!Array.isArray(raw)) throw new Error(`ردّ ${name}: refunds ليست مصفوفة`);
  return raw.map((entry) => toRecord(entry as Record<string, unknown>));
}

export function createProviderRefundRepository(sql: Sql): ProviderRefundRepository {
  return {
    open: (input) =>
      guard("rpc.request_provider_refund", async () => {
        const rows = await sql`select request_provider_refund(
            ${input.paymentId}::uuid,
            ${input.actorUserId}::uuid,
            ${input.reasonCode}::text,
            ${input.reason}::text,
            ${input.reference}::text,
            ${input.idempotencyKey}::text
          ) as result`;
        const envelope = readEnvelope((rows[0] as { result?: unknown } | undefined)?.result);
        if (envelope === null) throw new Error("ردّ request_provider_refund غير مفهوم");
        if (!envelope.ok) return { ok: false as const, error: envelope.error ?? "UNKNOWN" };
        const record = toRecord({
          ...envelope,
          payment_transaction_id: input.paymentId,
          idempotency_key: input.idempotencyKey,
        });
        return {
          ok: true as const,
          alreadyExists: envelope.already_exists === true,
          refund: record,
        };
      }),

    recordOutcome: (input) =>
      guard("rpc.record_provider_refund_outcome", async () => {
        const rows = await sql`select record_provider_refund_outcome(
            ${input.refundId}::uuid,
            ${input.status}::text,
            ${input.providerRefundId}::text,
            ${input.amountMinor}::integer,
            ${input.currency}::text,
            ${input.providerStatus}::text,
            ${input.error}::text
          ) as result`;
        const envelope = readEnvelope((rows[0] as { result?: unknown } | undefined)?.result);
        if (envelope === null) throw new Error("ردّ record_provider_refund_outcome غير مفهوم");
        if (!envelope.ok) return { ok: false as const, error: envelope.error ?? "UNKNOWN" };
        return {
          ok: true as const,
          duplicate: envelope.duplicate === true,
          status: String(envelope.status) as ProviderRefundState,
        };
      }),

    findByProviderTransaction: (provider, providerTransactionId) =>
      guard("rpc.find_provider_refunds_by_transaction", async () => {
        const rows = await sql`select find_provider_refunds_by_transaction(
            ${provider}::text, ${providerTransactionId}::text
          ) as result`;
        const envelope = readEnvelope((rows[0] as { result?: unknown } | undefined)?.result);
        if (envelope === null || !envelope.ok) {
          throw new Error("ردّ find_provider_refunds_by_transaction غير مفهوم");
        }
        return rowsOf(envelope, "find_provider_refunds_by_transaction");
      }),

    listOpen: (input) =>
      guard("rpc.list_open_provider_refunds", async () => {
        const rows = await sql`select list_open_provider_refunds(
            ${input.cityId}::uuid, ${input.olderThanSeconds}::integer, ${input.limit}::integer
          ) as result`;
        const envelope = readEnvelope((rows[0] as { result?: unknown } | undefined)?.result);
        if (envelope === null || !envelope.ok) {
          throw new Error("ردّ list_open_provider_refunds غير مفهوم");
        }
        return rowsOf(envelope, "list_open_provider_refunds");
      }),
  };
}
