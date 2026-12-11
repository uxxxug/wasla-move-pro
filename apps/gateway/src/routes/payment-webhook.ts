/**
 * الغرض: استقبال ويبهوك الدفع بعد إثبات أصله وإعادة قراءة الدفعة من خادم المزوّد.
 * الحالة: منفّذ فعلياً؛ لا تؤخذ حالة أو مبلغ أو معرّف معاملتنا من حمولة خارجية.
 * ينتمي إلى: apps/gateway/src/routes
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/server.ts بعد تركيب PaymentProvider.
 * ملاحظات مستقبلية: التسجيل لا يتضمن السر ولا الجسم الخام؛ الجسم يحفظ في القاعدة
 * فقط ضمن RPC التدقيقي بعد قبول الحدث.
 */

import { type Context, Hono } from "hono";
import {
  type ConfirmPaymentDeps,
  confirmSubscriptionPayment,
  handleProviderRefundWebhook,
  type ProviderRefundRepository,
} from "../../../../packages/application/financial/index.ts";
import type { PaymentProvider } from "../../../../packages/application/financial/ports.ts";
import type { PaymentTransactionId } from "../../../../packages/domain/financial/index.ts";
import type { RateLimiter } from "../rate-limit/fixed-window.ts";
import { clientAddress, rateLimitRejection } from "../rate-limit/guard.ts";
import { readBounded } from "./telegram-webhook.ts";

export const PAYMENT_WEBHOOK_MAX_BYTES = 256 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSACTION_METADATA_KEY = "waslah_transaction_id";

export interface PaymentWebhookDependencies {
  /** المزوّد المركّب؛ غيابه يعطّل المسار بدلاً من قبول ويبهوك قديم غير موثّق. */
  readonly provider?: PaymentProvider;
  readonly confirmDeps: ConfirmPaymentDeps;
  /**
   * مستودعُ محاولاتِ الاسترداد (WR-84). غيابُه يرفضُ ويبهوكَ الاستردادِ بـ503 فيُعيدُه
   * المزوّد — ولا يمرُّ أبداً بتأكيدِ الدفعةِ كما كانَ قبلَ البند.
   */
  readonly refunds?: ProviderRefundRepository;
  readonly log?: (message: string, meta: Record<string, unknown>) => void;
  /** توافق تركيبي مؤقت فقط؛ لا يُقرأ ولا يُستخدم للتحقق. */
  readonly webhookSecret?: string;
  /** توافق تركيبي مؤقت فقط؛ الاسم الفعلي provider.name. */
  readonly providerName?: string;
  /**
   * حاصرُ المعدَّلِ — **اختياريٌّ في النوعِ لا في التشغيلِ**: يُمرَّرُ من موضعِ
   * التركيبِ (`apps/gateway/src/index.ts`) بأرقامِ `rate-limit/policy.ts`، ويغيبُ في
   * اختباراتِ المسارِ التي لا تقيسُ الحدَّ. وغيابُه **مُعلَنٌ في السِجلِّ** لا
   * مسكوتٌ عنه، وحاجزُ `check-rate-limit-coverage` يطلبُ نصَّ تركيبِه.
   */
  readonly limits?: { readonly perAddress: RateLimiter };
}

function rejected(c: Context, error: string, status: 400 | 401 | 409 | 422 | 503) {
  return c.json({ ok: false, error }, status);
}

export function createPaymentWebhookRoutes(deps: PaymentWebhookDependencies): Hono {
  const app = new Hono();

  app.post("/webhook/payment", async (c) => {
    /**
     * الحدُّ قبلَ قراءةِ الجسمِ وقبلَ التحقُّقِ: **السرُّ لا يَحُدُّ** — مَن لا
     * يعرفُه يُرَدُّ بعدَ تحقُّقٍ يُحسَبُ لكلِّ نداءٍ. والرقمُ واسعٌ عن قصدٍ لأنَّ
     * المزوّدَ يُعيدُ الإرسالَ ودفعةٌ مفقودةٌ **مالٌ لا طلبٌ** (`SEC-07`).
     */
    const exceeded = rateLimitRejection(
      c,
      await deps.limits?.perAddress.hit(
        `payment-webhook:${clientAddress(c.req.header("x-forwarded-for"))}`,
      ),
    );
    if (exceeded !== null) return exceeded;
    /**
     * **والحدُّ قبلَ فحصِ التركيبِ** لا بعدَه: بابٌ غيرُ مُهيَّأٍ يُجيبُ `503`، وذاكَ
     * جوابٌ يُحسَبُ ثمنُه أيضاً — فلا يُترَكُ سطحٌ مكشوفٌ بلا عدٍّ لأنَّه معطَّلٌ.
     */

    if (deps.provider === undefined) {
      deps.log?.("payment.webhook.route_disabled", {});
      return rejected(c, "PAYMENT_PROVIDER_NOT_CONFIGURED", 503);
    }
    const declaredLength = Number(c.req.header("content-length") ?? Number.NaN);
    if (Number.isFinite(declaredLength) && declaredLength > PAYMENT_WEBHOOK_MAX_BYTES) {
      return rejected(c, "PAYLOAD_TOO_LARGE", 400);
    }
    const raw = await readBounded(c.req.raw.body, PAYMENT_WEBHOOK_MAX_BYTES);
    if (raw === null) return rejected(c, "PAYLOAD_TOO_LARGE", 400);

    // Moyasar يثبت السر داخل الجسم؛ لا HMAC أو ترويسة مخترعة هنا.
    const verified = await deps.provider.verifyWebhook(raw, c.req.raw.headers);
    if (!verified.ok) {
      deps.log?.("payment.webhook.untrusted", { detail: verified.error.detail });
      return rejected(c, "INVALID_WEBHOOK", 401);
    }

    // ويبهوكُ استردادٍ لا يمرُّ بتأكيدِ الدفعة: يُعادُ جلبُ الاستردادِ من المزوّد (WR-84).
    if (verified.value.kind === "refund") {
      if (deps.refunds === undefined) {
        deps.log?.("payment.webhook.refund_path_disabled", {});
        return rejected(c, "REFUND_PATH_NOT_CONFIGURED", 503);
      }
      const handled = await handleProviderRefundWebhook(
        { providerTransactionId: verified.value.providerTransactionId },
        {
          refunds: deps.refunds,
          provider: deps.provider,
          ...(deps.log === undefined ? {} : { log: deps.log }),
        },
      );
      if (!handled.ok) {
        deps.log?.("payment.webhook.refund_rejected", { detail: handled.error.detail });
        return rejected(c, "REFUND_RECONCILIATION_FAILED", 503);
      }
      if (handled.value.matched === 0) {
        // استردادٌ لم يبدأ من وصلة (لوحةُ المزوّد): لا يُكتَبُ بلا مديرٍ فاعل — يُبلَّغ.
        deps.log?.("payment.webhook.refund_unmatched", {});
        return rejected(c, "UNMATCHED_PROVIDER_REFUND", 422);
      }
      return c.json({ ok: true, kind: "refund", statuses: handled.value.statuses }, 200);
    }

    // لا نقرأ status أو amount أو metadata من الحدث. هذه اللقطة من API المزوّد.
    const snapshot = await deps.provider.fetchTransaction(verified.value.providerTransactionId);
    if (!snapshot.ok) {
      deps.log?.("payment.webhook.provider_lookup_failed", { detail: snapshot.error.detail });
      return rejected(c, "PROVIDER_LOOKUP_FAILED", 503);
    }
    if (snapshot.value.id !== verified.value.providerTransactionId) {
      deps.log?.("payment.webhook.transaction_mismatch", {});
      return rejected(c, "PROVIDER_TRANSACTION_MISMATCH", 400);
    }

    const localId = snapshot.value.metadata[TRANSACTION_METADATA_KEY];
    if (localId === undefined || !UUID_PATTERN.test(localId)) {
      deps.log?.("payment.webhook.unowned_provider_transaction", {});
      return rejected(c, "UNOWNED_PROVIDER_TRANSACTION", 422);
    }
    const local = await deps.confirmDeps.payments.findById(localId as PaymentTransactionId);
    if (!local.ok) {
      deps.log?.("payment.webhook.local_lookup_failed", { detail: local.error.detail });
      return rejected(c, "LOCAL_TRANSACTION_LOOKUP_FAILED", 503);
    }
    if (local.value === null) {
      deps.log?.("payment.webhook.unknown_transaction", {});
      return rejected(c, "UNKNOWN_TRANSACTION", 422);
    }
    if (local.value.provider !== deps.provider.name) {
      deps.log?.("payment.webhook.provider_ownership_mismatch", {});
      return rejected(c, "PROVIDER_MISMATCH", 422);
    }
    if (
      local.value.amount.amount !== snapshot.value.amount ||
      local.value.amount.currency.toUpperCase() !== snapshot.value.currency.toUpperCase()
    ) {
      deps.log?.("payment.webhook.amount_mismatch", {
        transactionId: local.value.id,
      });
      return rejected(c, "AMOUNT_OR_CURRENCY_MISMATCH", 422);
    }

    const confirmed = await confirmSubscriptionPayment(
      {
        transactionId: local.value.id,
        providerTransactionId: snapshot.value.id,
        newStatus: snapshot.value.status,
        providerAmount: snapshot.value.amount,
        providerCurrency: snapshot.value.currency,
        webhookEventId: verified.value.id,
        provider: deps.provider.name,
        rawPayload: raw,
      },
      deps.confirmDeps,
    );
    if (!confirmed.ok) {
      deps.log?.("payment.webhook.confirmation_rejected", { detail: confirmed.error.detail });
      return rejected(c, "CONFIRMATION_REJECTED", 409);
    }

    return c.json(
      {
        ok: true,
        transactionId: confirmed.value.transactionId,
        duplicate: confirmed.value.duplicate,
      },
      200,
    );
  });

  return app;
}
