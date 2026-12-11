/**
 * الغرض: فرعُ الاستردادِ في ويبهوكِ الدفع (WR-84): حدثُ `refund` لا يمرُّ بتأكيدِ
 *   الدفعة أبداً، ويُحسَمُ بإعادةِ الجلبِ من المزوّد على `provider_refunds`.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { createPaymentWebhookRoutes } from "../../apps/gateway/src/routes/payment-webhook.ts";
import type {
  PaymentRepository,
  ProviderEvent,
  ProviderRefundSnapshot,
  RefundCapablePaymentProvider,
} from "../../packages/application/financial/ports.ts";
import type {
  ProviderRefundRecord,
  ProviderRefundRepository,
  ProviderRefundState,
} from "../../packages/application/financial/provider-refunds.ts";
import { PortFailureError } from "../../packages/application/ports/index.ts";
import { err, ok } from "../../packages/shared/result/index.ts";

const chargeId = "chg_TEST0000000000000000001";

function provider(
  remote: ProviderRefundSnapshot | null,
): RefundCapablePaymentProvider & { fetches: number } {
  const state = {
    name: "tap",
    fetches: 0,
    async chargeSubscription() {
      return err(new PortFailureError("tap", "NOT_USED"));
    },
    async verifyWebhook() {
      return ok({
        id: "tap:refund:re_1:REFUNDED:1",
        type: "refund.refunded",
        kind: "refund",
        providerTransactionId: chargeId,
        providerRefundId: "re_1",
      } satisfies ProviderEvent);
    },
    async fetchTransaction() {
      throw new Error("fetchTransaction must not be called for a refund event");
    },
    async requestRefund() {
      throw new Error("requestRefund must not be called when the provider already has the refund");
    },
    async fetchRefund() {
      state.fetches += 1;
      return ok(remote);
    },
  };
  return state as RefundCapablePaymentProvider & { fetches: number };
}

function refunds(
  rows: ProviderRefundRecord[],
): ProviderRefundRepository & { recorded: ProviderRefundState[] } {
  const recorded: ProviderRefundState[] = [];
  return {
    recorded,
    open: async () => ok({ ok: false, error: "NOT_USED" }),
    recordOutcome: async (input) => {
      recorded.push(input.status);
      return ok({ ok: true, duplicate: false, status: input.status });
    },
    findByProviderTransaction: async () => ok(rows),
    listOpen: async () => ok([]),
  };
}

const open: ProviderRefundRecord = {
  id: "33333333-3333-4333-8333-333333333333",
  cityId: null,
  paymentTransactionId: "11111111-1111-4111-8111-111111111111",
  provider: "tap",
  providerTransactionId: chargeId,
  providerRefundId: "re_1",
  amountMinor: 25_000,
  currency: "SAR",
  status: "pending",
  idempotencyKey: "admin-refund:x",
  reasonCode: "requested_by_customer",
  attempt: 1,
  lastError: null,
};

const payments = new Proxy({} as PaymentRepository, {
  get: () => () => {
    throw new Error("payment confirmation must not run for a refund event");
  },
});

async function post(deps: Parameters<typeof createPaymentWebhookRoutes>[0]) {
  return createPaymentWebhookRoutes(deps).request("/webhook/payment", {
    method: "POST",
    body: JSON.stringify({ id: "re_1" }),
    headers: { hashstring: "x" },
  });
}

describe("ويبهوكُ الاسترداد (WR-84)", () => {
  it("يعيدُ الجلبَ ويسجّلُ ما يقولُه المزوّد، ولا يلمسُ تأكيدَ الدفعة", async () => {
    const fake = provider({
      providerRefundId: "re_1",
      providerTransactionId: chargeId,
      status: "succeeded",
      amount: 25_000,
      currency: "SAR",
      providerStatus: "REFUNDED",
    });
    const repo = refunds([open]);
    const response = await post({
      provider: fake,
      refunds: repo,
      confirmDeps: { payments, events: { record: async () => ok(true) } },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, kind: "refund", statuses: ["succeeded"] });
    expect(fake.fetches).toBe(1);
    expect(repo.recorded).toEqual(["succeeded"]);
  });

  it("استردادٌ لم يبدأ من وصلة ⇒ 422 ولا كتابة", async () => {
    const repo = refunds([]);
    const response = await post({
      provider: provider(null),
      refunds: repo,
      confirmDeps: { payments, events: { record: async () => ok(true) } },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ ok: false, error: "UNMATCHED_PROVIDER_REFUND" });
    expect(repo.recorded).toEqual([]);
  });

  it("بلا مستودعِ استرداد ⇒ 503 فيُعيدُه المزوّد، ولا يُعامَلُ كتأكيدِ دفعة", async () => {
    const response = await post({
      provider: provider(null),
      confirmDeps: { payments, events: { record: async () => ok(true) } },
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "REFUND_PATH_NOT_CONFIGURED" });
  });
});
