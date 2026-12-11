/**
 * الغرض: عقدُ الاستردادِ لمحوّلَي Tap وMoyasar الحقيقيَّين على خادمِ HTTP محلّيٍّ فعليّ
 *   (WR-84) — شكلُ الطلب، المصادقة، مفتاحُ اللا-تكرار، تعيينُ الحالات، توقيعُ ويبهوكِ
 *   الاسترداد، ومنعُ الردِّ المزدوجِ تحتَ المهلةِ و5xx.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/integration
 *
 * لا يُستدعى خادمُ Tap ولا Moyasar الحقيقيّ، ولا مفتاحَ حقيقيّاً: المفاتيحُ نصوصٌ وهميّة،
 * والردودُ لقطاتٌ بشكلِ التوثيقِ الرسميّ في `tests/fixtures/payment-providers/`.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDefinitiveProviderRejection } from "../../packages/application/financial/ports.ts";
import { createMoyasarProvider } from "../../packages/infrastructure/financial/moyasar-provider.ts";
import { withPaymentGuard } from "../../packages/infrastructure/financial/payment-guard.ts";
import { createPaymentProvider } from "../../packages/infrastructure/financial/payment-provider-factory.ts";
import {
  createTapProvider,
  mapTapRefundStatus,
  refundHashString,
} from "../../packages/infrastructure/financial/tap-provider.ts";

const secretKey = "sk_test_not_a_real_key";
const webhookSecret = "whsec_not_a_real_secret";
const chargeId = "chg_TEST0000000000000000001";
const refundId = "33333333-3333-4333-8333-333333333333";
const sar = (amount: number) => ({ amount, currency: "SAR" });

function fixture(name: string, replacements: Record<string, string> = {}): Record<string, unknown> {
  let text = readFileSync(
    new URL(`../fixtures/payment-providers/${name}`, import.meta.url),
    "utf8",
  );
  for (const [from, to] of Object.entries(replacements)) text = text.replaceAll(from, to);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  delete parsed._source;
  return parsed;
}

interface Seen {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}
const servers: ReturnType<typeof Bun.serve>[] = [];
function serve(handler: (request: Request, seen: Seen[]) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const text = request.method === "POST" ? await request.text() : "";
      const entry: Seen = {
        method: request.method,
        path: new URL(request.url).pathname,
        authorization: request.headers.get("authorization"),
        body: text === "" ? null : JSON.parse(text),
      };
      seen.push(entry);
      return handler(request, seen);
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, seen };
}
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function tap(url: string, maxAttempts = 3) {
  return createTapProvider({
    secretKey,
    redirectUrl: "https://example.invalid/paid",
    postUrl: "https://example.invalid/webhook/payment",
    baseUrl: `${url}/v2`,
    timeoutMs: 200,
    maxAttempts,
  });
}
function moyasar(url: string) {
  return createMoyasarProvider({
    secretKey,
    webhookSecret,
    callbackUrl: "https://example.invalid/paid",
    baseUrl: `${url}/v1`,
    timeoutMs: 200,
    maxAttempts: 3,
  });
}

const refundInput = {
  providerTransactionId: chargeId,
  refundId,
  amount: sar(25_000),
  idempotencyKey: "admin-refund:44444444-4444-4444-8444-444444444444",
  reasonCode: "requested_by_customer" as const,
};

describe("Tap — POST /v2/refunds", () => {
  it("يرسلُ charge_id والمبلغَ العشريَّ والسببَ ومرجعَ التاجرِ ومفتاحَ اللا-تكرار بـBearer", async () => {
    const { url, seen } = serve(() =>
      Response.json(fixture("tap-refund-pending.json", { __REFUND_ID__: refundId })),
    );
    const result = await tap(url).requestRefund(refundInput);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      providerRefundId: "re_TEST0000000000000000001",
      providerTransactionId: chargeId,
      status: "pending",
      amount: 25_000,
      currency: "SAR",
      providerStatus: "PENDING",
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.path).toBe("/v2/refunds");
    expect(seen[0]?.authorization).toBe(`Bearer ${secretKey}`);
    expect(seen[0]?.body).toEqual({
      charge_id: chargeId,
      amount: 250,
      currency: "SAR",
      reason: "requested_by_customer",
      reference: { merchant: refundId, idempotent: refundInput.idempotencyKey },
      metadata: { waslah_refund_id: refundId },
      post: { url: "https://example.invalid/webhook/payment" },
    });
  });

  it("5xx ثمّ نجاح: الإعادةُ بالمفتاحِ نفسِه حرفياً — فلا استردادَ ثانياً", async () => {
    const { url, seen } = serve((_r, all) =>
      all.length === 1
        ? new Response("upstream", { status: 502 })
        : Response.json(fixture("tap-refund-refunded.json", { __REFUND_ID__: refundId })),
    );
    const result = await tap(url).requestRefund(refundInput);
    expect(result.ok && result.value.status).toBe("succeeded");
    expect(seen).toHaveLength(2);
    expect(seen[0]?.body).toEqual(seen[1]?.body);
  });

  it("4xx قاطعٌ لا يُعاد؛ 429 ليسَ قاطعاً", async () => {
    const bad = serve(() => Response.json({ errors: [{ code: "1108" }] }, { status: 400 }));
    const rejected = await tap(bad.url).requestRefund(refundInput);
    expect(!rejected.ok && rejected.error.detail).toBe("TAP_HTTP_400");
    expect(bad.seen).toHaveLength(1);
    expect(isDefinitiveProviderRejection("TAP_HTTP_400")).toBe(true);
    const limited = serve(() => new Response("slow down", { status: 429 }));
    const throttled = await tap(limited.url).requestRefund(refundInput);
    expect(!throttled.ok && throttled.error.detail).toBe("TAP_HTTP_429");
    expect(isDefinitiveProviderRejection("TAP_HTTP_429")).toBe(false);
    expect(isDefinitiveProviderRejection("TAP_NETWORK_OR_TIMEOUT")).toBe(false);
    expect(isDefinitiveProviderRejection("PAYMENT_CIRCUIT_OPEN")).toBe(false);
    expect(isDefinitiveProviderRejection("MOYASAR_PAYMENT_NOT_REFUNDABLE")).toBe(true);
  });

  it("ردٌّ لدفعةٍ أخرى أو بحالةٍ مجهولة أو مشوّهٌ يُرفَض ولا يُسجَّل", async () => {
    for (const [patch, code] of [
      [{ charge_id: "chg_OTHER" }, "TAP_REFUND_CHARGE_MISMATCH"],
      [{ status: "SOMETHING_NEW" }, "TAP_MALFORMED_REFUND_RESPONSE"],
      [{ amount: "2.505" }, "TAP_UNREPRESENTABLE_AMOUNT"],
    ] as const) {
      const { url } = serve(() =>
        Response.json({
          ...fixture("tap-refund-refunded.json", { __REFUND_ID__: refundId }),
          ...patch,
        }),
      );
      const result = await tap(url).requestRefund(refundInput);
      expect(!result.ok && result.error.detail).toBe(code);
    }
    const garbage = serve(() => new Response("<html>", { status: 200 }));
    const broken = await tap(garbage.url).requestRefund(refundInput);
    expect(!broken.ok && broken.error.detail).toBe("TAP_MALFORMED_REFUND_RESPONSE");
  });

  it("الحالاتُ المنشورةُ كلُّها مُعيَّنة، والمجهولُ null", () => {
    expect(mapTapRefundStatus("REFUNDED")).toBe("succeeded");
    for (const s of ["PENDING", "IN_PROGRESS", "INITIATED", "UNKNOWN"])
      expect(mapTapRefundStatus(s)).toBe("pending");
    expect(mapTapRefundStatus("CANCELLED")).toBe("canceled");
    for (const s of ["FAILED", "DECLINED", "RESTRICTED", "RESTRICRTED"])
      expect(mapTapRefundStatus(s)).toBe("failed");
    for (const s of ["TIMEDOUT", "EXPIRED"]) expect(mapTapRefundStatus(s)).toBe("expired");
    expect(mapTapRefundStatus("CAPTURED")).toBeNull();
    expect(mapTapRefundStatus(42)).toBeNull();
  });
});

describe("Tap — قراءةُ الاسترداد", () => {
  it("بالمعرّف: GET /v2/refunds/{id}", async () => {
    const { url, seen } = serve(() =>
      Response.json(fixture("tap-refund-refunded.json", { __REFUND_ID__: refundId })),
    );
    const result = await tap(url).fetchRefund({
      providerTransactionId: chargeId,
      providerRefundId: "re_TEST0000000000000000001",
      refundId,
      amount: sar(25_000),
    });
    expect(result.ok && result.value?.status).toBe("succeeded");
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.path).toBe("/v2/refunds/re_TEST0000000000000000001");
  });

  it("بلا معرّف: POST /v2/refunds/list بالدفعة ومطابقةُ reference.merchant", async () => {
    const { url, seen } = serve(() =>
      Response.json(fixture("tap-refund-list.json", { __REFUND_ID__: refundId })),
    );
    const found = await tap(url).fetchRefund({
      providerTransactionId: chargeId,
      providerRefundId: null,
      refundId,
      amount: sar(25_000),
    });
    expect(found.ok && found.value?.providerRefundId).toBe("re_TEST0000000000000000001");
    expect(seen[0]?.path).toBe("/v2/refunds/list");
    expect(seen[0]?.body).toEqual({ charges: [chargeId], limit: 50 });
    const none = await tap(url).fetchRefund({
      providerTransactionId: chargeId,
      providerRefundId: null,
      refundId: "55555555-5555-4555-8555-555555555555",
      amount: sar(25_000),
    });
    expect(none.ok && none.value).toBeNull();
  });

  it("مرجعٌ واحدٌ باستردادَين يُعلَنُ غموضاً لا يُحسَم آلياً", async () => {
    const list = fixture("tap-refund-list.json", { __REFUND_ID__: refundId }) as {
      refunds: unknown[];
    };
    const twice = {
      ...list,
      refunds: [list.refunds[0], { ...(list.refunds[0] as object), id: "re_TEST2" }],
    };
    const { url } = serve(() => Response.json(twice));
    const result = await tap(url).fetchRefund({
      providerTransactionId: chargeId,
      providerRefundId: null,
      refundId,
      amount: sar(25_000),
    });
    expect(!result.ok && result.error.detail).toBe("TAP_REFUND_REFERENCE_AMBIGUOUS");
  });
});

describe("Tap — ويبهوكُ الاسترداد (hashstring)", () => {
  const body = fixture("tap-refund-refunded.json", { __REFUND_ID__: refundId });
  const signed = (payload: Record<string, unknown>) =>
    createHmac("sha256", secretKey)
      .update(
        // المتّجهُ يُبنى بخطواتِ التوثيقِ (https://developers.tap.company/docs/webhook):
        // المبلغُ بصيغتِه العشريّةِ القياسيّة، وx_created من created في أعلى الكائن.
        `x_id${payload.id}x_amount250.00x_currencySARx_gateway_referencex_payment_referencex_status${payload.status}x_created${payload.created}`,
      )
      .digest("hex");

  it("توقيعٌ صحيحٌ ⇒ حدثٌ من صنفِ refund بمعرّفِ الدفعةِ ومعرّفِ الاسترداد", async () => {
    const provider = tap("http://127.0.0.1:9");
    const verified = await provider.verifyWebhook(
      JSON.stringify(body),
      new Headers({ hashstring: signed(body) }),
    );
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value).toEqual({
      id: `tap:refund:re_TEST0000000000000000001:REFUNDED:${body.created}`,
      type: "refund.refunded",
      kind: "refund",
      providerTransactionId: chargeId,
      providerRefundId: "re_TEST0000000000000000001",
    });
    // المتّجهُ اليدويُّ والدالّةُ المُصدَّرةُ متطابقان.
    expect(
      refundHashString({
        id: String(body.id),
        amount: "250.00",
        currency: "SAR",
        gatewayReference: "",
        paymentReference: "",
        status: String(body.status),
        created: String(body.created),
      }),
    ).toBe(
      `x_id${body.id}x_amount250.00x_currencySARx_gateway_referencex_payment_referencex_status${body.status}x_created${body.created}`,
    );
  });

  it("تلاعبٌ بالحالةِ أو المبلغِ أو غيابُ التوقيع يُرفَض", async () => {
    const provider = tap("http://127.0.0.1:9");
    const sig = signed(body);
    const tampered = await provider.verifyWebhook(
      JSON.stringify({ ...body, status: "FAILED" }),
      new Headers({ hashstring: sig }),
    );
    expect(!tampered.ok && tampered.error.detail).toBe("TAP_WEBHOOK_SIGNATURE_MISMATCH");
    const amount = await provider.verifyWebhook(
      JSON.stringify({ ...body, amount: 2500 }),
      new Headers({ hashstring: sig }),
    );
    expect(!amount.ok && amount.error.detail).toBe("TAP_WEBHOOK_SIGNATURE_MISMATCH");
    const missing = await provider.verifyWebhook(JSON.stringify(body), new Headers());
    expect(!missing.ok && missing.error.detail).toBe("TAP_WEBHOOK_HASHSTRING_MISSING");
    const noCharge = await provider.verifyWebhook(
      JSON.stringify({ ...body, charge_id: undefined }),
      new Headers({ hashstring: sig }),
    );
    expect(!noCharge.ok && noCharge.error.detail).toBe("TAP_WEBHOOK_MALFORMED");
  });
});

describe("Tap — منعُ الخصمِ المزدوج عندَ إنشاءِ الدفعة", () => {
  it("POST /v2/charges يحملُ reference.idempotent = مفتاحَ المعاملة", async () => {
    const { url, seen } = serve(() =>
      Response.json({
        id: "chg_TEST1",
        status: "INITIATED",
        transaction: { url: "https://example.invalid/pay" },
      }),
    );
    const result = await tap(url).chargeSubscription({
      transactionId: "11111111-1111-4111-8111-111111111111" as never,
      driverId: "22222222-2222-4222-8222-222222222222" as never,
      amount: sar(25_000),
      idempotencyKey: "sub-charge-key-0001",
    } as never);
    expect(result.ok).toBe(true);
    expect((seen[0]?.body as { reference: unknown } | undefined)?.reference).toEqual({
      transaction: "11111111-1111-4111-8111-111111111111",
      idempotent: "sub-charge-key-0001",
    });
  });
});

describe("Moyasar — POST /v1/payments/{id}/refund", () => {
  const paymentId = "pay_TEST0000000000000001";
  const input = { ...refundInput, providerTransactionId: paymentId };

  it("يقرأُ الدفعةَ أوّلاً ثمّ يطلبُ مرّةً واحدةً بالمبلغِ بالوحداتِ الصغرى وBasic", async () => {
    const { url, seen } = serve((request) =>
      request.method === "GET"
        ? Response.json(fixture("moyasar-payment-paid.json"))
        : Response.json(fixture("moyasar-payment-refunded.json")),
    );
    const result = await moyasar(url).requestRefund(input);
    expect(result.ok && result.value).toEqual({
      providerRefundId: null,
      providerTransactionId: paymentId,
      status: "succeeded",
      amount: 25_000,
      currency: "SAR",
      providerStatus: "REFUNDED",
    });
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual([
      `GET /v1/payments/${paymentId}`,
      `POST /v1/payments/${paymentId}/refund`,
    ]);
    expect(seen[1]?.body).toEqual({ amount: 25_000 });
    expect(seen[1]?.authorization).toBe(`Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`);
  });

  it("مُستَرَدّةٌ سلفاً ⇒ نجاحٌ بلا نداءِ استردادٍ ثانٍ", async () => {
    const { url, seen } = serve(() => Response.json(fixture("moyasar-payment-refunded.json")));
    const result = await moyasar(url).requestRefund(input);
    expect(result.ok && result.value.status).toBe("succeeded");
    expect(seen.filter((s) => s.method === "POST")).toHaveLength(0);
  });

  it("5xx بعدَ أن نفّذَ المزوّدُ الردّ ⇒ إعادةُ القراءةِ تحسمُه نجاحاً، ولا POST ثانٍ", async () => {
    let refunded = false;
    const { url, seen } = serve((request) => {
      if (request.method === "POST") {
        refunded = true;
        return new Response("gateway", { status: 504 });
      }
      return Response.json(
        fixture(refunded ? "moyasar-payment-refunded.json" : "moyasar-payment-paid.json"),
      );
    });
    const result = await moyasar(url).requestRefund(input);
    expect(result.ok && result.value.status).toBe("succeeded");
    expect(seen.filter((s) => s.method === "POST")).toHaveLength(1);
  });

  it("4xx والدفعةُ ما زالت paid ⇒ رفضٌ قاطع؛ دفعةٌ failed ⇒ لا تُستَرَدّ", async () => {
    const bad = serve((request) =>
      request.method === "GET"
        ? Response.json(fixture("moyasar-payment-paid.json"))
        : Response.json({ type: "invalid_request_error" }, { status: 400 }),
    );
    const rejected = await moyasar(bad.url).requestRefund(input);
    expect(!rejected.ok && rejected.error.detail).toBe("MOYASAR_HTTP_400");
    const failed = serve(() =>
      Response.json({ ...fixture("moyasar-payment-paid.json"), status: "failed" }),
    );
    const notRefundable = await moyasar(failed.url).requestRefund(input);
    expect(!notRefundable.ok && notRefundable.error.detail).toBe("MOYASAR_PAYMENT_NOT_REFUNDABLE");
    expect(failed.seen.filter((s) => s.method === "POST")).toHaveLength(0);
  });

  it("fetchRefund: refunded ⇒ لقطة، paid ⇒ null، ردٌّ جزئيٌّ ⇒ pending", async () => {
    const refunded = serve(() => Response.json(fixture("moyasar-payment-refunded.json")));
    const a = await moyasar(refunded.url).fetchRefund({ ...input, providerRefundId: null });
    expect(a.ok && a.value?.status).toBe("succeeded");
    const paid = serve(() => Response.json(fixture("moyasar-payment-paid.json")));
    const b = await moyasar(paid.url).fetchRefund({ ...input, providerRefundId: null });
    expect(b.ok && b.value).toBeNull();
    const partial = serve(() =>
      Response.json({ ...fixture("moyasar-payment-paid.json"), refunded: 1000 }),
    );
    const c = await moyasar(partial.url).fetchRefund({ ...input, providerRefundId: null });
    expect(c.ok && c.value?.status).toBe("pending");
  });

  it("ويبهوك payment_refunded بسرٍّ صحيح ⇒ حدثُ refund؛ وبسرٍّ خاطئ يُرفَض", async () => {
    const provider = moyasar("http://127.0.0.1:9");
    const good = fixture("moyasar-webhook-payment-refunded.json", { __SECRET__: webhookSecret });
    const verified = await provider.verifyWebhook(JSON.stringify(good), new Headers());
    expect(verified.ok && verified.value).toEqual({
      id: "evt_TEST0000000000000001",
      type: "payment_refunded",
      kind: "refund",
      providerTransactionId: paymentId,
      providerRefundId: null,
    });
    const bad = fixture("moyasar-webhook-payment-refunded.json", { __SECRET__: "wrong" });
    const rejected = await provider.verifyWebhook(JSON.stringify(bad), new Headers());
    expect(!rejected.ok && rejected.error.detail).toBe("MOYASAR_WEBHOOK_SECRET_MISMATCH");
    const paidEvent = await provider.verifyWebhook(
      JSON.stringify({ ...good, type: "payment_paid" }),
      new Headers(),
    );
    expect(paidEvent.ok && paidEvent.value.kind).toBe("charge");
  });
});

describe("المصنعُ والحاجز", () => {
  it("Tap وMoyasar من المصنعِ قادرانِ على الاسترداد؛ manual ليسَ قادراً", () => {
    const tapBuilt = createPaymentProvider("tap", {
      tap: { secretKey, redirectUrl: "https://example.invalid/paid" },
    });
    const moyasarBuilt = createPaymentProvider("moyasar", {
      moyasar: { secretKey, webhookSecret, callbackUrl: "https://example.invalid/paid" },
    });
    const manual = createPaymentProvider("manual", {});
    expect(
      tapBuilt.ok && typeof (tapBuilt.value as { requestRefund?: unknown }).requestRefund,
    ).toBe("function");
    expect(
      moyasarBuilt.ok && typeof (moyasarBuilt.value as { fetchRefund?: unknown }).fetchRefund,
    ).toBe("function");
    expect(
      manual.ok && (manual.value as { requestRefund?: unknown }).requestRefund,
    ).toBeUndefined();
  });

  it("مهلةُ الحاجزِ تُعيدُ INDETERMINATE لا رفضاً قاطعاً", async () => {
    const { url } = serve(async () => {
      await Bun.sleep(400);
      return Response.json({});
    });
    const guarded = withPaymentGuard(tap(url, 1));
    const result = await guarded.requestRefund(refundInput);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(isDefinitiveProviderRejection(result.error.detail)).toBe(false);
  });
});
