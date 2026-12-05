/**
 * الغرض: `WR-49` — صفحةُ العملاءِ في لوحةِ الإدارة: كلُّ عميلٍ (راكبٍ أو صاحبِ طلبِ
 *   توصيل) بحصيلةِ طلباتِه وتقييمِ السائقينَ له وتقييمِه هو للسائقين، مع فلترِ المدينةِ
 *   والحالةِ والتقييمِ المنخفضِ وبحثٍ بالاسمِ أو الجوّالِ أو تلغرام. الاسمُ رابطٌ إلى
 *   صفحةِ العميلِ الكاملة.
 * الحالة: منفّذ فعلياً — أمرُ المالكِ 2026-11-11 (WR-49).
 * ينتمي إلى: apps/admin-dashboard/pages
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/routes/admin-ui.ts
 */

import { EMPTY_CELL, formatAge, formatDateTime, formatNumber } from "../format.ts";
import { badge, escapeHtml, metricCard, section, table } from "../layout.ts";
import { type ContactOptions, contactLink } from "./contact.ts";
import { type CustomerRow, starsCell } from "./customer-detail.ts";
import type { CityOption } from "./drivers.ts";

export interface CustomersFilters {
  readonly cityId: string | null;
  readonly status: string | null;
  readonly low: boolean;
  readonly query: string | null;
}

export interface CustomersPageTotals {
  readonly total: number;
  readonly blocked: number;
  readonly withOrders: number;
  readonly averageReceived: number | null;
  readonly averageGiven: number | null;
}

export interface CustomersPageData {
  readonly rows: readonly CustomerRow[];
  readonly cities: readonly CityOption[];
  readonly filters: CustomersFilters;
  readonly totals: CustomersPageTotals;
  readonly total: number;
  readonly limit: number;
  /** حدُّ «التقييم المنخفض» المعروضُ في الفلتر. */
  readonly lowBelow: number;
  readonly now: Date;
  /** WR-50: «فتح محادثة» — عمودٌ يظهرُ حينَ يُعَدُّ بوتُ الدعم. */
  readonly contact?: ContactOptions;
}

const STATUS_LABEL: Readonly<Record<string, string>> = {
  active: "نشط",
  blocked: "محظور",
};

function average(value: number | null): string {
  return value === null ? "—" : formatNumber(Math.round(value * 100) / 100);
}

export function renderCustomersPage(data: CustomersPageData): string {
  const cityOptions = data.cities
    .map(
      (city) =>
        `<option value="${escapeHtml(city.id)}"${
          data.filters.cityId === city.id ? " selected" : ""
        }>${escapeHtml(city.nameAr)}</option>`,
    )
    .join("");
  const statusOptions = Object.entries(STATUS_LABEL)
    .map(
      ([value, label]) =>
        `<option value="${escapeHtml(value)}"${
          data.filters.status === value ? " selected" : ""
        }>${escapeHtml(label)}</option>`,
    )
    .join("");

  const filters = `<form class="filters" method="get" action="/admin/customers">
  <label>المدينة
    <select name="city">
      <option value="">كل المدن</option>${cityOptions}
    </select>
  </label>
  <label>الحالة
    <select name="status">
      <option value="">الكل</option>${statusOptions}
    </select>
  </label>
  <label>التقييم
    <select name="rating">
      <option value="">الكل</option>
      <option value="low"${data.filters.low ? " selected" : ""}>أقلّ من ${escapeHtml(
        formatNumber(data.lowBelow),
      )} من السائقين</option>
    </select>
  </label>
  <label>بحث
    <input type="search" name="q" value="${escapeHtml(data.filters.query ?? "")}"
           placeholder="اسم أو جوال أو معرّف تلغرام">
  </label>
  <button type="submit">تطبيق</button>
</form>`;

  const cards = `<div class="cards">
${metricCard("العملاء", formatNumber(data.totals.total))}
${metricCard("طلبوا مرّةً على الأقل", formatNumber(data.totals.withOrders))}
${metricCard("محظورون", formatNumber(data.totals.blocked))}
${metricCard("متوسّط تقييم السائقين للعملاء", average(data.totals.averageReceived), "غير المُعلَّم")}
${metricCard("متوسّط تقييم العملاء للسائقين", average(data.totals.averageGiven), "غير المُعلَّم")}
</div>`;

  const withContact = data.contact !== undefined;
  const rows = data.rows.map((row) => [
    `<div><a href="/admin/customers/${escapeHtml(row.riderId)}">${escapeHtml(
      row.fullName ?? "بلا اسم",
    )}</a></div>
     <div class="card-hint mono">${escapeHtml(row.telegramId)}${
       row.telegramUsername === null ? "" : ` · @${escapeHtml(row.telegramUsername)}`
     }${row.phone === null ? "" : ` · ${escapeHtml(row.phone)}`}</div>`,
    `<span class="mono">${escapeHtml(row.cityCode)}</span>`,
    [
      row.isBlocked ? badge("محظور", "bad") : badge("نشط", "ok"),
      row.isErased ? badge("ممسوح", "muted") : "",
      row.alsoDriver ? badge("سائق أيضاً", "warn") : "",
    ]
      .filter((part) => part !== "")
      .join(" "),
    `${formatNumber(row.totalOrders)} <span class="card-hint">مكتمل ${formatNumber(
      row.completedOrders,
    )} · ملغى ${formatNumber(row.cancelledOrders)}</span>`,
    starsCell(row.ratingAverage, row.ratingCount),
    starsCell(row.givenAverage, row.givenCount),
    row.lastOrderAt === null
      ? EMPTY_CELL
      : `${escapeHtml(formatDateTime(row.lastOrderAt))}<div class="card-hint">${escapeHtml(
          formatAge(row.lastOrderAt, data.now),
        )}</div>`,
    formatDateTime(row.registeredAt),
    ...(withContact ? [row.isErased ? EMPTY_CELL : contactLink(data.contact, row.userId)] : []),
  ]);

  const note =
    data.total > data.rows.length
      ? `يُعرض ${formatNumber(data.rows.length)} من ${formatNumber(
          data.total,
        )} — الأحدث تسجيلاً أولاً، ضيِّق البحث لرؤية البقية.`
      : `${formatNumber(data.total)} عميلاً يطابق الفلتر.`;

  return `<h1>العملاء</h1>
${cards}
${filters}
${section(
  "القائمة",
  table({
    headers: [
      "العميل",
      "المدينة",
      "الحالة",
      "الطلبات",
      "تقييم السائقين له",
      "تقييمه للسائقين",
      "آخر طلب",
      "مسجَّل منذ",
      ...(withContact ? ["تواصل"] : []),
    ],
    rows,
    emptyText: "لا عميل يطابق هذا الفلتر.",
    caption: "قائمة العملاء",
  }),
  note,
)}`;
}
