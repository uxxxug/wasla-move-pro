/**
 * الغرض: يثبتُ على PostgreSQL حقيقيٍّ دورةَ الاستردادِ عندَ المزوّد (WR-84):
 *   فتحُ محاولةٍ واحدةٍ تحتَ السباق، لا-تكرارُ المفتاح، الحسمُ بالحالاتِ الخمس،
 *   منعُ الردِّ المزدوج، أثرُ التدقيق، والمُطابِقُ لما بقيَ غيرَ محسوم.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/integration
 *
 * المزوّدُ هنا مزوّدٌ وهميٌّ في الذاكرة يطبّقُ `RefundCapablePaymentProvider` كما
 * هو؛ عقدُ HTTP لـTap وMoyasar يُثبَتُ في `provider-refunds-http.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type {
  ProviderRefundRequest,
  ProviderRefundSnapshot,
  RefundCapablePaymentProvider,
} from "../../packages/application/financial/ports.ts";
import {
  handleProviderRefundWebhook,
  reconcileProviderRefunds,
  requestProviderRefund,
} from "../../packages/application/financial/provider-refunds.ts";
import { PortFailureError } from "../../packages/application/ports/index.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import { createProviderRefundRepository } from "../../packages/infrastructure/financial/provider-refund-adapters.ts";
import { err, ok, type Result } from "../../packages/shared/result/index.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;
let sql: Sql;
let seq = 0;
const base = 7_300_000_000 + (Date.now() % 500_000_000);
/** معرّفُ استردادٍ عندَ المزوّد فريدٌ لكلِّ تشغيل — القيدُ (provider, provider_refund_id) فريد. */
const rid = (label: string) => `re_${label}_${crypto.randomUUID().slice(0, 8)}`;

interface Fixture {
  cityId: string;
  driverId: string;
  adminId: string;
  driverUserId: string;
}

async function fixture(): Promise<Fixture> {
  seq += 1;
  const city = (await sql<{ id: string }[]>`select id from cities order by code limit 1`)[0];
  if (!city) throw new Error("city missing");
  const driverUser = (
    await sql<{ id: string }[]>`insert into users(city_id,telegram_id,full_name,phone,role)
      values(${city.id},${base + seq},${`استرداد ${seq}`},${`+9665${String(base + seq).slice(-8)}`},'driver') returning id`
  )[0];
  const admin = (
    await sql<{ id: string }[]>`insert into users(city_id,telegram_id,full_name,phone,role)
      values(${city.id},${base + 200000 + seq},${`مدير ${seq}`},${`+9665${String(base + 200000 + seq).slice(-8)}`},'admin') returning id`
  )[0];
  if (!driverUser || !admin) throw new Error("user missing");
  const driver = (
    await sql<{ id: string }[]>`insert into drivers(city_id,user_id,vehicle_type,plate_number)
      values(${city.id},${driverUser.id},'sedan',${`PR-${base + seq}`}) returning id`
  )[0];
  if (!driver) throw new Error("driver missing");
  return { cityId: city.id, driverId: driver.id, adminId: admin.id, driverUserId: driverUser.id };
}

async function paidPayment(
  f: Fixture,
  provider: "tap" | "moyasar" | "manual",
  amount = 25_000,
): Promise<{ id: string; chargeId: string }> {
  const key = `pr-pay-${crypto.randomUUID()}`;
  const created = await sql<{ result: { transaction_id: string } }[]>`select create_payment(
      ${f.cityId}::uuid, ${f.driverId}::uuid, 'driver_subscription', ${amount}, 'SAR', ${provider},
      null, 'pending', ${key}, ${sql.json({ plan: "transport" })}) as result`;
  const id = created[0]?.result.transaction_id;
  if (!id) throw new Error("payment missing");
  const chargeId = `chg_TEST${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
  await sql`select confirm_payment(${id}::uuid, ${chargeId}, 'active')`;
  return { id, chargeId };
}

/** مزوّدٌ وهميٌّ يسجّلُ كلَّ طلبٍ ويُجيبُ بما يُبرمَج — لا شبكةَ ولا مفاتيح. */
function fakeProvider(name: "tap" | "moyasar") {
  const state = {
    requests: [] as ProviderRefundRequest[],
    fetches: 0,
    nextRequest: null as
      | null
      | ((input: ProviderRefundRequest) => Result<ProviderRefundSnapshot, PortFailureError>),
    remote: new Map<string, ProviderRefundSnapshot>(),
  };
  const provider: RefundCapablePaymentProvider = {
    name,
    async chargeSubscription() {
      return err(new PortFailureError(name, "NOT_USED"));
    },
    async verifyWebhook() {
      return err(new PortFailureError(name, "NOT_USED"));
    },
    async fetchTransaction() {
      return err(new PortFailureError(name, "NOT_USED"));
    },
    async requestRefund(input) {
      state.requests.push(input);
      const answer =
        state.nextRequest?.(input) ??
        ok({
          providerRefundId: `re_${input.refundId}`,
          providerTransactionId: input.providerTransactionId,
          status: "succeeded",
          amount: input.amount.amount,
          currency: input.amount.currency,
          providerStatus: "REFUNDED",
        } satisfies ProviderRefundSnapshot);
      if (answer.ok) state.remote.set(input.refundId, answer.value);
      return answer;
    },
    async fetchRefund(input) {
      state.fetches += 1;
      return ok(state.remote.get(input.refundId) ?? null);
    },
  };
  return { provider, state };
}

async function refundRow(paymentId: string) {
  return sql<
    {
      status: string;
      attempt: number;
      last_error: string | null;
      provider_refund_id: string | null;
    }[]
  >`
    select status, attempt, last_error, provider_refund_id from provider_refunds
     where payment_transaction_id = ${paymentId}::uuid order by attempt`;
}
async function paymentStatus(paymentId: string): Promise<string | undefined> {
  return (
    await sql<
      { status: string }[]
    >`select status from payment_transactions where id = ${paymentId}::uuid`
  )[0]?.status;
}
async function auditActions(paymentId: string): Promise<string[]> {
  const rows = await sql<{ action: string }[]>`select action from audit_log
     where entity_id = ${paymentId}::uuid and action like 'provider_refund.%' order by created_at, action`;
  return rows.map((r) => r.action).sort();
}

beforeAll(async () => {
  if (DATABASE_URL) sql = createSql({ connectionString: DATABASE_URL });
});
afterAll(async () => {
  if (DATABASE_URL) await sql.end();
});

describeIf("WR-84 — الاستردادُ عندَ المزوّد على قاعدةٍ حقيقيّة", () => {
  it("نجاحٌ: محاولةٌ واحدة، الدفعةُ refunded، سجلُّ subscription_refunds وتدقيق", async () => {
    const f = await fixture();
    const pay = await paidPayment(f, "tap");
    const fake = fakeProvider("tap");
    const repo = createProviderRefundRepository(sql);
    const result = await requestProviderRefund(
      {
        paymentId: pay.id,
        actorUserId: f.adminId,
        reasonCode: "requested_by_customer",
        reason: "طلب السائق",
        reference: "TICKET-1",
        idempotencyKey: `admin-refund:${crypto.randomUUID()}`,
      },
      { refunds: repo, provider: fake.provider },
    );
    expect(result.ok && result.value.status).toBe("succeeded");
    expect(fake.state.requests).toHaveLength(1);
    expect(fake.state.requests[0]?.amount).toEqual({ amount: 25_000, currency: "SAR" });
    expect(await paymentStatus(pay.id)).toBe("refunded");
    const local = await sql<{ destination: string; reference: string }[]>`
      select destination, reference from subscription_refunds where payment_transaction_id = ${pay.id}::uuid`;
    expect(local).toHaveLength(1);
    expect(local[0]?.destination).toBe("provider_refund");
    expect(await auditActions(pay.id)).toEqual(
      ["provider_refund.requested", "provider_refund.succeeded"].sort(),
    );
  });

  it("سباقُ نقرتَين بمفتاحَين: محاولةٌ حيّةٌ واحدة ونداءٌ واحدٌ للمزوّد", async () => {
    const f = await fixture();
    const pay = await paidPayment(f, "tap");
    const fake = fakeProvider("tap");
    const repo = createProviderRefundRepository(sql);
    const input = (key: string) => ({
      paymentId: pay.id,
      actorUserId: f.adminId,
      reasonCode: "duplicate" as const,
      reason: "دفعة مكررة",
      reference: "TICKET-2",
      idempotencyKey: key,
    });
    const [a, b] = await Promise.all([
      requestProviderRefund(input(`k-a-${crypto.randomUUID()}`), {
        refunds: repo,
        provider: fake.provider,
      }),
      requestProviderRefund(input(`k-b-${crypto.randomUUID()}`), {
        refunds: repo,
        provider: fake.provider,
      }),
    ]);
    const outcomes = [a, b].map((r) => (r.ok ? r.value.status : r.error.detail)).sort();
    expect(outcomes).toHaveLength(2);
    expect(outcomes.filter((o) => o === "succeeded")).toHaveLength(1);
    expect(
      outcomes.some((o) =>
        [
          "PROVIDER_REFUND_ALREADY_OPEN",
          "PAYMENT_ALREADY_REFUNDED",
          "PAYMENT_NOT_REFUNDABLE",
        ].includes(o),
      ),
    ).toBe(true);
    expect(fake.state.requests).toHaveLength(1);
    expect(await refundRow(pay.id)).toHaveLength(1);
  });

  it("المفتاحُ نفسُه متزامناً يعيدُ المحاولةَ نفسَها ولا يطلبُ المزوّدَ مرّتين", async () => {
    const f = await fixture();
    const pay = await paidPayment(f, "moyasar");
    const fake = fakeProvider("moyasar");
    const repo = createProviderRefundRepository(sql);
    const key = `same-${crypto.randomUUID()}`;
    const input = {
      paymentId: pay.id,
      actorUserId: f.adminId,
      reasonCode: "requested_by_customer" as const,
      reason: "طلب",
      reference: "TICKET-3",
      idempotencyKey: key,
    };
    const [a, b] = await Promise.all([
      requestProviderRefund(input, { refunds: repo, provider: fake.provider }),
      requestProviderRefund(input, { refunds: repo, provider: fake.provider }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.value.refundId).toBe(b.value.refundId);
    expect(await refundRow(pay.id)).toHaveLength(1);
    expect(await paymentStatus(pay.id)).toBe("refunded");
    // الثاني إمّا وجدَها محسومةً أو سألَ المزوّدَ قبلَ أيِّ طلب؛ لا طلبَ ثانٍ أبداً.
    expect(fake.state.requests).toHaveLength(1);
  });

  it("رفضٌ قاطع (4xx) ⇒ failed، والدفعةُ باقيةٌ active، ومحاولةٌ ثانيةٌ جائزة", async () => {
    const f = await fixture();
    const pay = await paidPayment(f, "tap");
    const fake = fakeProvider("tap");
    fake.state.nextRequest = () => err(new PortFailureError("tap", "TAP_HTTP_400"));
    const repo = createProviderRefundRepository(sql);
    const first = await requestProviderRefund(
      {
        paymentId: pay.id,
        actorUserId: f.adminId,
        reasonCode: "requested_by_customer",
        reason: "طلب",
        reference: "TICKET-4",
        idempotencyKey: `fail-${crypto.randomUUID()}`,
      },
      { refunds: repo, provider: fake.provider },
    );
    expect(first.ok && first.value.status).toBe("failed");
    expect(first.ok && first.value.providerError).toBe("TAP_HTTP_400");
    expect(await paymentStatus(pay.id)).toBe("active");
    fake.state.nextRequest = null;
    const second = await requestProviderRefund(
      {
        paymentId: pay.id,
        actorUserId: f.adminId,
        reasonCode: "requested_by_customer",
        reason: "طلب ثانٍ",
        reference: "TICKET-4b",
        idempotencyKey: `fail2-${crypto.randomUUID()}`,
      },
      { refunds: repo, provider: fake.provider },
    );
    expect(second.ok && second.value.status).toBe("succeeded");
    const rows = await refundRow(pay.id);
    expect(rows.map((r) => [r.attempt, r.status])).toEqual([
      [1, "failed"],
      [2, "succeeded"],
    ]);
    expect(await auditActions(pay.id)).toContain("provider_refund.failed");
  });

  it("مهلةٌ غيرُ محسومة ⇒ requested بخطئها، والاستردادُ المحلّيُّ ممنوع، والمُطابِقُ يحسمُ بلا طلبٍ ثانٍ", async () => {
    const f = await fixture();
    const pay = await paidPayment(f, "tap");
    const fake = fakeProvider("tap");
    // المزوّدُ نفّذَ الاستردادَ لكنّ الردَّ لم يصل: الحقيقةُ عندَه، والخطأُ عندنا.
    const timeout0001Id = rid("TIMEOUT");
    fake.state.nextRequest = (input) => {
      fake.state.remote.set(input.refundId, {
        providerRefundId: timeout0001Id,
        providerTransactionId: input.providerTransactionId,
        status: "succeeded",
        amount: input.amount.amount,
        currency: input.amount.currency,
        providerStatus: "REFUNDED",
      });
      return err(new PortFailureError("tap", "PAYMENT_TIMEOUT_INDETERMINATE_TAP"));
    };
    const repo = createProviderRefundRepository(sql);
    const first = await requestProviderRefund(
      {
        paymentId: pay.id,
        actorUserId: f.adminId,
        reasonCode: "requested_by_customer",
        reason: "طلب",
        reference: "TICKET-5",
        idempotencyKey: `timeout-${crypto.randomUUID()}`,
      },
      { refunds: repo, provider: fake.provider },
    );
    expect(first.ok && first.value.status).toBe("requested");
    const rows = await refundRow(pay.id);
    expect(rows[0]?.last_error).toBe("PAYMENT_TIMEOUT_INDETERMINATE_TAP");
    expect(await paymentStatus(pay.id)).toBe("active");

    // استردادٌ محلّيٌّ موازٍ (رصيد محفظة) لا يجوزُ والمزوّدُ ربما ردَّ المال.
    const local = await sql<
      { result: { ok: boolean; error?: string } }[]
    >`select refund_subscription_payment(
        ${pay.id}::uuid, 25000, 'wallet_credit', ${f.adminId}::uuid, 'موازٍ', 'LOCAL-1') as result`;
    expect(local[0]?.result).toMatchObject({ ok: false, error: "PROVIDER_REFUND_IN_PROGRESS" });

    fake.state.nextRequest = null;
    const reconciled = await reconcileProviderRefunds(
      { cityId: f.cityId, olderThanSeconds: 0, limit: 500 },
      { refunds: repo, provider: fake.provider },
    );
    expect(reconciled.ok).toBe(true);
    expect((await refundRow(pay.id))[0]?.status).toBe("succeeded");
    expect((await refundRow(pay.id))[0]?.provider_refund_id).toBe(timeout0001Id);
    expect(await paymentStatus(pay.id)).toBe("refunded");
    // طلبٌ واحدٌ فقط لهذه المحاولة: المُطابِقُ سألَ ووجدَ ولم يُعِد الطلب. (القاعدةُ
    // المشتركةُ قد تحملُ محاولاتٍ مفتوحةً من تشغيلاتٍ سابقة فيمرُّ بها المُطابِقُ أيضاً.)
    const refundId = first.ok ? first.value.refundId : "";
    expect(fake.state.requests.filter((r) => r.refundId === refundId)).toHaveLength(1);
  });

  it("pending ثمّ ويبهوك ⇒ يُعادُ الجلبُ ويُحسَم؛ تكرارُ الويبهوكِ لا يكرّرُ الأثر", async () => {
    const f = await fixture();
    const pay = await paidPayment(f, "tap");
    const fake = fakeProvider("tap");
    const pending0001Id = rid("PENDING");
    fake.state.nextRequest = (input) =>
      ok({
        providerRefundId: pending0001Id,
        providerTransactionId: input.providerTransactionId,
        status: "pending",
        amount: input.amount.amount,
        currency: input.amount.currency,
        providerStatus: "PENDING",
      });
    const repo = createProviderRefundRepository(sql);
    const first = await requestProviderRefund(
      {
        paymentId: pay.id,
        actorUserId: f.adminId,
        reasonCode: "requested_by_customer",
        reason: "طلب",
        reference: "TICKET-6",
        idempotencyKey: `pending-${crypto.randomUUID()}`,
      },
      { refunds: repo, provider: fake.provider },
    );
    expect(first.ok && first.value.status).toBe("pending");
    const refundId = first.ok ? first.value.refundId : "";
    fake.state.remote.set(refundId, {
      providerRefundId: pending0001Id,
      providerTransactionId: pay.chargeId,
      status: "succeeded",
      amount: 25_000,
      currency: "SAR",
      providerStatus: "REFUNDED",
    });
    const hook = await handleProviderRefundWebhook(
      { providerTransactionId: pay.chargeId },
      { refunds: repo, provider: fake.provider },
    );
    expect(hook.ok && hook.value.statuses).toEqual(["succeeded"]);
    const again = await handleProviderRefundWebhook(
      { providerTransactionId: pay.chargeId },
      { refunds: repo, provider: fake.provider },
    );
    expect(again.ok && again.value.matched).toBe(1);
    expect(again.ok && again.value.statuses).toEqual([]);
    const local =
      await sql`select 1 from subscription_refunds where payment_transaction_id = ${pay.id}::uuid`;
    expect(local).toHaveLength(1);
    expect(await auditActions(pay.id)).toEqual([
      "provider_refund.pending",
      "provider_refund.requested",
      "provider_refund.succeeded",
    ]);
  });

  it("canceled · expired نهائيّتان ولا تُغيَّران؛ مبلغٌ مخالفٌ يُرفَض", async () => {
    for (const status of ["canceled", "expired"] as const) {
      const f = await fixture();
      const pay = await paidPayment(f, "tap");
      const fake = fakeProvider("tap");
      const statusId = rid(status);
      fake.state.nextRequest = (input) =>
        ok({
          providerRefundId: statusId,
          providerTransactionId: input.providerTransactionId,
          status,
          amount: input.amount.amount,
          currency: "SAR",
          providerStatus: status.toUpperCase(),
        });
      const repo = createProviderRefundRepository(sql);
      const r = await requestProviderRefund(
        {
          paymentId: pay.id,
          actorUserId: f.adminId,
          reasonCode: "fraudulent",
          reason: "اختبار",
          reference: `TICKET-${status}`,
          idempotencyKey: `${status}-${crypto.randomUUID()}`,
        },
        { refunds: repo, provider: fake.provider },
      );
      expect(r.ok && r.value.status).toBe(status);
      const refundId = r.ok ? r.value.refundId : "";
      const late = await repo.recordOutcome({
        refundId,
        status: "succeeded",
        providerRefundId: statusId,
        amountMinor: 25_000,
        currency: "SAR",
        providerStatus: "REFUNDED",
        error: null,
      });
      expect(late.ok && late.value).toMatchObject({
        ok: false,
        error: "PROVIDER_REFUND_ALREADY_FINAL",
      });
      expect(await paymentStatus(pay.id)).toBe("active");
    }
    const f = await fixture();
    const pay = await paidPayment(f, "tap");
    const fake = fakeProvider("tap");
    const shortId = rid("SHORT");
    fake.state.nextRequest = (input) =>
      ok({
        providerRefundId: shortId,
        providerTransactionId: input.providerTransactionId,
        status: "succeeded",
        amount: 100,
        currency: "SAR",
        providerStatus: "REFUNDED",
      });
    const repo = createProviderRefundRepository(sql);
    const mismatch = await requestProviderRefund(
      {
        paymentId: pay.id,
        actorUserId: f.adminId,
        reasonCode: "requested_by_customer",
        reason: "اختبار",
        reference: "TICKET-amt",
        idempotencyKey: `amt-${crypto.randomUUID()}`,
      },
      { refunds: repo, provider: fake.provider },
    );
    expect(!mismatch.ok && mismatch.error.detail).toBe("PROVIDER_REFUND_AMOUNT_MISMATCH");
    expect(await paymentStatus(pay.id)).toBe("active");
  });

  it("الحرّاس: مزوّدٌ manual، غيرُ مدير، سببٌ مجهول، ومفتاحٌ لدفعةٍ أخرى", async () => {
    const f = await fixture();
    const repo = createProviderRefundRepository(sql);
    const manual = await paidPayment(f, "manual");
    const opened = await repo.open({
      paymentId: manual.id,
      actorUserId: f.adminId,
      reasonCode: "requested_by_customer",
      reason: "x",
      reference: "y",
      idempotencyKey: `manual-${crypto.randomUUID()}`,
    });
    expect(opened.ok && opened.value).toMatchObject({
      ok: false,
      error: "PROVIDER_NOT_REFUND_CAPABLE",
    });
    const tap = await paidPayment(f, "tap");
    const notAdmin = await repo.open({
      paymentId: tap.id,
      actorUserId: f.driverUserId,
      reasonCode: "requested_by_customer",
      reason: "x",
      reference: "y",
      idempotencyKey: `na-${crypto.randomUUID()}`,
    });
    expect(notAdmin.ok && notAdmin.value).toMatchObject({
      ok: false,
      error: "ADMIN_ACTOR_REQUIRED",
    });
    const badReason = await sql<
      { result: { ok: boolean; error: string } }[]
    >`select request_provider_refund(
        ${tap.id}::uuid, ${f.adminId}::uuid, 'because', 'x', 'y', ${`br-${crypto.randomUUID()}`}) as result`;
    expect(badReason[0]?.result.error).toBe("REFUND_REASON_CODE_INVALID");
    const key = `reuse-${crypto.randomUUID()}`;
    const one = await repo.open({
      paymentId: tap.id,
      actorUserId: f.adminId,
      reasonCode: "requested_by_customer",
      reason: "x",
      reference: "y",
      idempotencyKey: key,
    });
    expect(one.ok && one.value.ok).toBe(true);
    const other = await paidPayment(f, "tap");
    const reused = await repo.open({
      paymentId: other.id,
      actorUserId: f.adminId,
      reasonCode: "requested_by_customer",
      reason: "x",
      reference: "y",
      idempotencyKey: key,
    });
    expect(reused.ok && reused.value).toMatchObject({ ok: false, error: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("الجدولُ مغلقٌ على anon/authenticated (RLS + سحبُ الصلاحيّات)", async () => {
    const grants = await sql<{ grantee: string }[]>`
      select grantee from information_schema.role_table_grants
       where table_name = 'provider_refunds' and grantee in ('anon', 'authenticated')`;
    expect(grants).toHaveLength(0);
    const rls = await sql<{ relrowsecurity: boolean }[]>`
      select relrowsecurity from pg_class where relname = 'provider_refunds'`;
    expect(rls[0]?.relrowsecurity).toBe(true);
  });
});
