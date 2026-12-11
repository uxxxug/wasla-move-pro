/**
 * الغرض: استردادٌ حقيقيٌّ عندَ مزوّدِ الدفع (Tap · Moyasar) لدفعةِ اشتراكٍ — من فتحِ
 *   المحاولةِ في القاعدة، إلى نداءِ API المزوّد، إلى حسمِها بلقطةٍ من خادمِه.
 * الحالة: منفّذ فعلياً — البند WR-84.
 * ينتمي إلى: application/financial
 * يستخدمه: apps/gateway (مسارُ المدير + ويبهوكُ الاسترداد) وapps/workers (المُطابِق).
 *
 * ## الثوابت
 *
 * ١. **القاعدةُ أوّلاً ثمّ المزوّد**: `request_provider_refund` تقفلُ الدفعةَ وتفتحُ محاولةً
 *    حيّةً واحدةً (فهرسٌ فريدٌ جزئيّ)؛ طلبٌ متزامنٌ ثانٍ يُرفَضُ قبل أن يصلَ المزوّد —
 *    فلا ردَّ مزدوجاً من سباقِ نقرتَين.
 * ٢. **لا يُصدَّقُ إلّا خادمُ المزوّد**: الويبهوكُ تنبيهٌ يُتحقَّقُ توقيعُه ثمّ يُعادُ الجلب؛
 *    ما يُكتَبُ هوَ ما تقولُه `fetchRefund`/`requestRefund` لا ما يحملُه الطلب.
 * ٣. **غيرُ المحسومِ لا يُسمّى فشلاً**: مهلةٌ أو 5xx أو قاطعٌ مفتوحٌ يُبقي المحاولةَ
 *    `requested` بخطئها، والمُطابِقُ يسألُ المزوّدَ لاحقاً. وحدَه الرفضُ القاطعُ (4xx)
 *    يصيرُ `failed` فيجوزُ للمديرِ محاولةٌ جديدة.
 * ٤. **الدفترُ في Core** (W-7 · DEP-CORE-002): هنا تُحسَمُ حالةُ الدفعةِ محلّياً
 *    (`refund_subscription_payment` بوجهة `provider_refund`) ولا يُكتَبُ قيدٌ ماليّ.
 */

import { err, ok, type Result } from "../../shared/result/index.ts";
import type { PortFailureError } from "../ports/index.ts";
import {
  isDefinitiveProviderRejection,
  isRefundCapable,
  type PaymentProvider,
  type ProviderRefundReasonCode,
  type ProviderRefundSnapshot,
  type RefundCapablePaymentProvider,
} from "./ports.ts";

export type ProviderRefundState =
  | "requested"
  | "pending"
  | "succeeded"
  | "failed"
  | "canceled"
  | "expired";

export interface ProviderRefundRecord {
  readonly id: string;
  readonly cityId: string | null;
  readonly paymentTransactionId: string;
  readonly provider: string;
  readonly providerTransactionId: string;
  readonly providerRefundId: string | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly status: ProviderRefundState;
  readonly idempotencyKey: string;
  readonly reasonCode: ProviderRefundReasonCode;
  readonly attempt: number;
  readonly lastError: string | null;
}

export type ProviderRefundOpenOutcome =
  | { readonly ok: true; readonly alreadyExists: boolean; readonly refund: ProviderRefundRecord }
  | { readonly ok: false; readonly error: string };

export type ProviderRefundRecordOutcome =
  | {
      readonly ok: true;
      readonly duplicate: boolean;
      readonly status: ProviderRefundState;
    }
  | { readonly ok: false; readonly error: string };

/** منفذُ القاعدة (RPCs في `20261214130000_wr_84_provider_refunds.sql`). */
export interface ProviderRefundRepository {
  open(input: {
    readonly paymentId: string;
    readonly actorUserId: string;
    readonly reasonCode: ProviderRefundReasonCode;
    readonly reason: string;
    readonly reference: string;
    readonly idempotencyKey: string;
  }): Promise<Result<ProviderRefundOpenOutcome, PortFailureError>>;
  recordOutcome(input: {
    readonly refundId: string;
    readonly status: ProviderRefundState;
    readonly providerRefundId: string | null;
    readonly amountMinor: number | null;
    readonly currency: string | null;
    readonly providerStatus: string | null;
    readonly error: string | null;
  }): Promise<Result<ProviderRefundRecordOutcome, PortFailureError>>;
  findByProviderTransaction(
    provider: string,
    providerTransactionId: string,
  ): Promise<Result<readonly ProviderRefundRecord[], PortFailureError>>;
  listOpen(input: {
    readonly cityId: string;
    readonly olderThanSeconds: number;
    readonly limit: number;
  }): Promise<Result<readonly ProviderRefundRecord[], PortFailureError>>;
}

export interface ProviderRefundDeps {
  readonly refunds: ProviderRefundRepository;
  readonly provider: PaymentProvider;
  readonly log?: (event: string, fields: Readonly<Record<string, unknown>>) => void;
}

export class ProviderRefundError {
  readonly code = "PROVIDER_REFUND_FAILED" as const;
  constructor(readonly detail: string) {}
}

export interface ProviderRefundResult {
  readonly refundId: string;
  readonly status: ProviderRefundState;
  readonly alreadyExists: boolean;
  /** آخرُ خطأٍ من المزوّد إن بقيت المحاولةُ غيرَ محسومةٍ أو فشلت. */
  readonly providerError: string | null;
}

function errorCode(detail: string): string {
  const code = detail
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .slice(0, 80);
  return code === "" ? "PROVIDER_ERROR" : code;
}

function capable(provider: PaymentProvider): RefundCapablePaymentProvider | null {
  return isRefundCapable(provider) ? provider : null;
}

/** يكتبُ لقطةَ المزوّدِ على المحاولة — الكتابةُ الوحيدةُ التي تُغيّرُ حالتَها. */
async function recordSnapshot(
  refund: ProviderRefundRecord,
  snapshot: ProviderRefundSnapshot,
  deps: ProviderRefundDeps,
): Promise<Result<ProviderRefundState, ProviderRefundError>> {
  if (snapshot.providerTransactionId !== refund.providerTransactionId) {
    return err(new ProviderRefundError("PROVIDER_REFUND_TRANSACTION_MISMATCH"));
  }
  const recorded = await deps.refunds.recordOutcome({
    refundId: refund.id,
    status: snapshot.status,
    providerRefundId: snapshot.providerRefundId,
    amountMinor: snapshot.amount,
    currency: snapshot.currency,
    providerStatus: snapshot.providerStatus,
    error: null,
  });
  if (!recorded.ok) return err(new ProviderRefundError(recorded.error.detail));
  if (!recorded.value.ok) return err(new ProviderRefundError(recorded.value.error));
  deps.log?.("provider_refund.recorded", {
    refundId: refund.id,
    status: recorded.value.status,
    duplicate: recorded.value.duplicate,
  });
  return ok(recorded.value.status);
}

/** يُبقي المحاولةَ حيّةً أو يُفشلُها بحسبِ طبيعةِ الإخفاق (الثابت ٣). */
async function recordFailure(
  refund: ProviderRefundRecord,
  failure: PortFailureError,
  deps: ProviderRefundDeps,
): Promise<Result<ProviderRefundState, ProviderRefundError>> {
  const definitive = isDefinitiveProviderRejection(failure.detail);
  const recorded = await deps.refunds.recordOutcome({
    refundId: refund.id,
    status: definitive ? "failed" : "requested",
    providerRefundId: null,
    amountMinor: null,
    currency: null,
    providerStatus: null,
    error: errorCode(failure.detail),
  });
  if (!recorded.ok) return err(new ProviderRefundError(recorded.error.detail));
  if (!recorded.value.ok) return err(new ProviderRefundError(recorded.value.error));
  deps.log?.("provider_refund.provider_error", {
    refundId: refund.id,
    definitive,
    error: errorCode(failure.detail),
  });
  return ok(recorded.value.status);
}

/**
 * يدفعُ محاولةً مفتوحةً خطوةً نحوَ الحسم. `lookupFirst` يسألُ المزوّدَ قبلَ أيِّ طلب:
 * لازمٌ لكلِّ محاولةٍ قد سبقَ إرسالُها (إعادةٌ بالمفتاح · المُطابِق) كي لا يُنشأَ ثانٍ.
 */
async function advance(
  refund: ProviderRefundRecord,
  provider: RefundCapablePaymentProvider,
  deps: ProviderRefundDeps,
  lookupFirst: boolean,
): Promise<
  Result<{ status: ProviderRefundState; providerError: string | null }, ProviderRefundError>
> {
  const amount = { amount: refund.amountMinor, currency: refund.currency };
  if (lookupFirst || refund.status === "pending") {
    const found = await provider.fetchRefund({
      providerTransactionId: refund.providerTransactionId,
      providerRefundId: refund.providerRefundId,
      refundId: refund.id,
      amount,
    });
    if (!found.ok) {
      // قراءةٌ متعذّرةٌ لا تُرسِلُ طلباً أعمى: تبقى المحاولةُ كما هيَ للدورةِ القادمة.
      const kept = await recordFailureKeepingState(refund, found.error, deps);
      if (!kept.ok) return kept;
      return ok({ status: kept.value, providerError: errorCode(found.error.detail) });
    }
    if (found.value !== null) {
      const status = await recordSnapshot(refund, found.value, deps);
      if (!status.ok) return status;
      return ok({ status: status.value, providerError: null });
    }
    // `pending` اختفى عندَ المزوّد لا يُعادُ طلبُه آلياً: يبقى لمراجعةٍ بشريّة.
    if (refund.status === "pending") return ok({ status: "pending", providerError: null });
  }
  const requested = await provider.requestRefund({
    providerTransactionId: refund.providerTransactionId,
    refundId: refund.id,
    amount,
    idempotencyKey: refund.idempotencyKey,
    reasonCode: refund.reasonCode,
  });
  if (!requested.ok) {
    const status = await recordFailure(refund, requested.error, deps);
    if (!status.ok) return status;
    return ok({ status: status.value, providerError: errorCode(requested.error.detail) });
  }
  const status = await recordSnapshot(refund, requested.value, deps);
  if (!status.ok) return status;
  return ok({ status: status.value, providerError: null });
}

/** إخفاقُ قراءةٍ: لا يُغيّرُ الحالةَ (requested يبقى requested، pending يبقى pending). */
async function recordFailureKeepingState(
  refund: ProviderRefundRecord,
  failure: PortFailureError,
  deps: ProviderRefundDeps,
): Promise<Result<ProviderRefundState, ProviderRefundError>> {
  if (refund.status !== "requested") {
    deps.log?.("provider_refund.lookup_failed", {
      refundId: refund.id,
      error: errorCode(failure.detail),
    });
    return ok(refund.status);
  }
  const recorded = await deps.refunds.recordOutcome({
    refundId: refund.id,
    status: "requested",
    providerRefundId: null,
    amountMinor: null,
    currency: null,
    providerStatus: null,
    error: errorCode(failure.detail),
  });
  if (!recorded.ok) return err(new ProviderRefundError(recorded.error.detail));
  if (!recorded.value.ok) return err(new ProviderRefundError(recorded.value.error));
  return ok("requested");
}

/** يطلبُ مديرُ المدينةِ استرداداً كاملاً لدفعةِ اشتراكٍ عندَ مزوّدِها. */
export async function requestProviderRefund(
  input: {
    readonly paymentId: string;
    readonly actorUserId: string;
    readonly reasonCode: ProviderRefundReasonCode;
    readonly reason: string;
    readonly reference: string;
    readonly idempotencyKey: string;
  },
  deps: ProviderRefundDeps,
): Promise<Result<ProviderRefundResult, ProviderRefundError>> {
  const provider = capable(deps.provider);
  if (provider === null) return err(new ProviderRefundError("PROVIDER_NOT_REFUND_CAPABLE"));
  const opened = await deps.refunds.open(input);
  if (!opened.ok) return err(new ProviderRefundError(opened.error.detail));
  if (!opened.value.ok) return err(new ProviderRefundError(opened.value.error));
  const { refund, alreadyExists } = opened.value;
  if (refund.provider !== provider.name) {
    // دفعةٌ عندَ مزوّدٍ غيرِ المُركَّبِ الآن: لا تُرسَلُ إلى غيرِ من قبضَها.
    return err(new ProviderRefundError("PROVIDER_MISMATCH"));
  }
  if (refund.status !== "requested" && refund.status !== "pending") {
    return ok({ refundId: refund.id, status: refund.status, alreadyExists, providerError: null });
  }
  const advanced = await advance(refund, provider, deps, alreadyExists);
  if (!advanced.ok) return advanced;
  return ok({
    refundId: refund.id,
    status: advanced.value.status,
    alreadyExists,
    providerError: advanced.value.providerError,
  });
}

/**
 * ويبهوكُ استردادٍ مُتحقَّقُ التوقيع: يُعيدُ قراءةَ كلِّ محاولةٍ حيّةٍ لتلك الدفعة من
 * خادمِ المزوّد. `unmatched` = استردادٌ لم يبدأ من وصلة (لوحةُ المزوّدِ يدوياً) — لا
 * يُكتَبُ بلا فاعلٍ إداريّ، بل يُبلَّغُ للمراجعة.
 */
export async function handleProviderRefundWebhook(
  input: { readonly providerTransactionId: string },
  deps: ProviderRefundDeps,
): Promise<
  Result<
    { readonly matched: number; readonly statuses: readonly ProviderRefundState[] },
    ProviderRefundError
  >
> {
  const provider = capable(deps.provider);
  if (provider === null) return err(new ProviderRefundError("PROVIDER_NOT_REFUND_CAPABLE"));
  const found = await deps.refunds.findByProviderTransaction(
    provider.name,
    input.providerTransactionId,
  );
  if (!found.ok) return err(new ProviderRefundError(found.error.detail));
  const open = found.value.filter((r) => r.status === "requested" || r.status === "pending");
  const statuses: ProviderRefundState[] = [];
  for (const refund of open) {
    const advanced = await advance(refund, provider, deps, true);
    if (!advanced.ok) return advanced;
    statuses.push(advanced.value.status);
  }
  if (found.value.length === 0) {
    deps.log?.("provider_refund.unmatched", { provider: provider.name });
  }
  return ok({ matched: found.value.length, statuses });
}

export interface ReconcileProviderRefundsOutcome {
  readonly examined: number;
  readonly settled: number;
  readonly stillOpen: number;
  readonly failed: number;
}

/** المُطابِقُ الدوريّ: كلُّ محاولةٍ حيّةٍ مضى عليها الحدُّ تُسألُ عنها خادمُ المزوّد. */
export async function reconcileProviderRefunds(
  input: { readonly cityId: string; readonly olderThanSeconds: number; readonly limit: number },
  deps: ProviderRefundDeps,
): Promise<Result<ReconcileProviderRefundsOutcome, ProviderRefundError>> {
  const provider = capable(deps.provider);
  if (provider === null) return ok({ examined: 0, settled: 0, stillOpen: 0, failed: 0 });
  const listed = await deps.refunds.listOpen(input);
  if (!listed.ok) return err(new ProviderRefundError(listed.error.detail));
  let settled = 0;
  let stillOpen = 0;
  let failed = 0;
  for (const refund of listed.value) {
    if (refund.provider !== provider.name) {
      stillOpen += 1;
      continue;
    }
    const advanced = await advance(refund, provider, deps, true);
    if (!advanced.ok) {
      failed += 1;
      deps.log?.("provider_refund.reconcile_failed", {
        refundId: refund.id,
        error: errorCode(advanced.error.detail),
      });
      continue;
    }
    if (advanced.value.status === "requested" || advanced.value.status === "pending")
      stillOpen += 1;
    else settled += 1;
  }
  return ok({ examined: listed.value.length, settled, stillOpen, failed });
}
