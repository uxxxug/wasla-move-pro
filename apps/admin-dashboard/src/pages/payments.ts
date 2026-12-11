/**
 * الغرض: صفحة لوحة الإدارة لاشتراكات الدفع — البند 8 (طبقة الدفع).
 *   تعرض معاملات الدفع الأخيرة، وحالةَ آخرِ استردادٍ عندَ المزوّد لكلٍّ منها،
 *   ونموذجَ «استرداد عند المزوّد» لدفعةٍ مفعّلةٍ عند Tap/Moyasar (WR-84).
 *   اشتراك السائق الشهري هو التدفّق الوحيد المفعّل؛ باقي الأغراض هياكل فقط.
 * الحالة: منفّذ فعلياً — البند 8 ثم WR-84.
 * ينتمي إلى: apps/admin-dashboard/pages
 * يستخدمه: apps/gateway/src/routes/admin-ui.ts
 */

import { formatDateTime } from "../format.ts";
import { type BadgeTone, badge, escapeHtml, section, table } from "../layout.ts";
import type { CityOption } from "./drivers.ts";

export interface PaymentTransactionRow {
  readonly id: string;
  readonly driverName: string;
  readonly cityName: string;
  readonly purpose: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly provider: string;
  readonly providerTransactionId: string | null;
  readonly status: string;
  readonly createdAt: Date;
  /** حالةُ آخرِ محاولةِ استردادٍ عندَ المزوّد (WR-84)، أو null إن لم تُطلَب. */
  readonly providerRefundStatus?: string | null;
}

/** مزوّداتٌ يُستَرَدُّ منها عبر API (WR-84) — `manual` ليسَ منها عن قصد. */
const REFUND_CAPABLE_PROVIDERS: ReadonlySet<string> = new Set(["tap", "moyasar"]);
const OPEN_REFUND_STATES: ReadonlySet<string> = new Set(["requested", "pending", "succeeded"]);

export interface PaymentPageData {
  readonly cityOptions: readonly CityOption[];
  readonly cityId: string;
  readonly cityName: string;
  readonly transactions: readonly PaymentTransactionRow[];
  readonly providerName: string | null;
  readonly environment: string | null;
  readonly driverSubscriptionEnabled: boolean;
  /** رمزُ CSRF؛ غيابُه أو غيابُ `refundsEnabled` يُخفي نموذجَ الاسترداد. */
  readonly csrfToken?: string;
  /** مسارُ الاسترداد مُركَّبٌ (مزوّدٌ قادرٌ + مستودع)؛ وإلّا لا يُعرَضُ زرٌّ لا يعمل. */
  readonly refundsEnabled?: boolean;
  /** نتيجةُ آخرِ طلبِ استرداد (من `?refund=`) تُعرَضُ نصّاً لا HTML. */
  readonly refundNotice?: string | null;
}

function refundCell(tx: PaymentTransactionRow, data: PaymentPageData): string {
  const status = tx.providerRefundStatus ?? null;
  const statusText =
    status === null
      ? ""
      : badge(
          `استرداد: ${status}`,
          status === "succeeded"
            ? "ok"
            : status === "requested" || status === "pending"
              ? "warn"
              : "bad",
        );
  const eligible =
    data.refundsEnabled === true &&
    data.csrfToken !== undefined &&
    tx.status === "active" &&
    tx.providerTransactionId !== null &&
    REFUND_CAPABLE_PROVIDERS.has(tx.provider) &&
    (status === null || !OPEN_REFUND_STATES.has(status));
  if (!eligible) return statusText === "" ? "—" : statusText;
  // مفتاحُ اللا-تكرار يُولَّدُ مع النموذج: إرسالُه مرّتين يعيدُ المحاولةَ نفسَها.
  return `${statusText}
  <form method="post" action="/admin/payments/${escapeHtml(tx.id)}/provider-refund" class="inline-form">
    <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken ?? "")}">
    <input type="hidden" name="idempotency_key" value="${escapeHtml(crypto.randomUUID())}">
    <label>السبب
      <select name="reason_code" required>
        <option value="requested_by_customer">بطلب السائق</option>
        <option value="duplicate">دفعة مكرّرة</option>
        <option value="fraudulent">احتيال</option>
      </select>
    </label>
    <input type="text" name="reason" required maxlength="500" placeholder="التفصيل" aria-label="تفصيل السبب">
    <input type="text" name="reference" required maxlength="200" placeholder="مرجع التذكرة" aria-label="مرجع التذكرة">
    <button type="submit">استرداد عند المزوّد</button>
  </form>`;
}

function statusBadge(status: string): string {
  const tone: BadgeTone =
    status === "active" ? "ok" : status === "pending" || status === "past_due" ? "warn" : "bad";
  return badge(status, tone);
}

function formatAmount(minor: number, currency: string): string {
  const major = (minor / 100).toFixed(2);
  return `${escapeHtml(currency)} ${escapeHtml(major)}`;
}

export function renderPaymentsPage(data: PaymentPageData): string {
  const rows = data.transactions.map((tx) => [
    escapeHtml(tx.driverName),
    escapeHtml(tx.cityName),
    escapeHtml(tx.purpose),
    formatAmount(tx.amountMinor, tx.currency),
    escapeHtml(tx.provider),
    tx.providerTransactionId === null ? "—" : escapeHtml(tx.providerTransactionId),
    statusBadge(tx.status),
    formatDateTime(tx.createdAt),
    refundCell(tx, data),
  ]);

  const cityPicker =
    data.cityOptions.length > 0
      ? `<div class="city-picker">
        <label for="pay-city">المدينة:</label>
        <select id="pay-city" data-nav-param="city" aria-label="اختر المدينة">
          ${data.cityOptions
            .map(
              (city) =>
                `<option value="${escapeHtml(city.id)}"${city.id === data.cityId ? " selected" : ""}>${escapeHtml(city.nameAr)}</option>`,
            )
            .join("")}
        </select>
      </div>`
      : "";

  return `<h1>المدفوعات والاشتراكات — ${escapeHtml(data.cityName)}</h1>\n${section(
    "المعاملات",
    `
    ${data.refundNotice === undefined || data.refundNotice === null ? "" : `<p role="status">نتيجة الاسترداد: ${escapeHtml(data.refundNotice)}</p>`}
    <div class="pay-status-bar">
      ${cityPicker}
      ${data.providerName !== null ? badge(`المزوّد: ${data.providerName}`, "ok") : ""}
      ${data.environment !== null ? badge(data.environment, data.environment === "production" ? "bad" : "warn") : ""}
      ${badge(data.driverSubscriptionEnabled ? "اشتراك السائق مفعّل" : "اشتراك السائق معطّل", data.driverSubscriptionEnabled ? "ok" : "muted")}
    </div>
    ${table({
      headers: [
        "السائق",
        "المدينة",
        "الغرض",
        "المبلغ",
        "المزوّد",
        "معرّف المزوّد",
        "الحالة",
        "التاريخ",
        "الاسترداد",
      ],
      rows,
      emptyText: "لا معاملات بعد",
    })}
    <p class="help-text">
      اشتراك السائق الشهري هو التدفّق الوحيد المفعّل. باقي الأغراض (دفع العملاء/التجار)
      هياكل فقط حتى أمر تفعيل صريح. الاسترداد عند المزوّد (Tap/Moyasar) كاملٌ لا جزئيّ،
      ويُحسَم بقراءة خادم المزوّد لا بالنقر: «requested/pending» تعني أنّ المُطابِق سيتابعها.
    </p>
    `,
  )}`;
}
