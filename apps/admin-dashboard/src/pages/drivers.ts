/**
 * الغرض: صفحة السائقين: تسجيل وتوثيق وحالة اشتراك وشهر مجاني وإتاحة، مع فعلين
 *   كتابيين حقيقيين (تغيير حالة التوثيق، والحظر/رفعه) يمرّان بدوالّ ذرّية تكتب
 *   سجلّ تدقيق — لا زرّ يُغيّر صفّاً بلا أثر.
 * الحالة: منفّذ فعلياً — المرحلة 2.7 (القسم د.1).
 * ينتمي إلى: apps/admin-dashboard/pages
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/routes/admin-ui.ts
 * ملاحظات مستقبلية: تفعيل اشتراك يدوياً يبقى في مسار الدعم (تذكرة) لأنه يقتضي إيصالاً.
 */

import { EMPTY_CELL, formatDateTime, formatNumber, formatStars } from "../format.ts";
import { type BadgeTone, badge, escapeHtml, section, table } from "../layout.ts";
import { type ContactOptions, contactLink } from "./contact.ts";

/**
 * FT-VERIFY-NOTICE — رموزُ نتيجةِ فعلِ التوثيقِ كما تُعرَضُ للمسؤولِ بعدَ التحويل.
 * كانَ المسارُ يحوّلُ بلا إشعارٍ أياً كانتِ النتيجةُ (نجاحاً أو رفضاً)، فوقعت في
 * التجربةِ المغلقةِ 2026-11-02: عشرونَ ضغطةَ «توثيق» على سائقٍ بلا وثائقٍ والرفضُ
 * يُسجَّلُ في السجلِّ (`INCOMPLETE_DOCUMENTS`) واللوحةُ صامتةٌ لا تعرضُ شيئاً.
 */
const VERIFICATION_NOTICE: Readonly<Record<string, string>> = {
  ok: "تمّ توثيقُ السائق — يبدأُ الشهرُ المجانيُّ تلقائيًّا إن لم يكن له اشتراكٌ سارٍ.",
  INCOMPLETE_DOCUMENTS:
    "رُفضَ التوثيقُ: مدينةُ السائقِ تُلزِمُهُ بوثائقَ لم يستوفِها. لا يحدثُ هذا إلا إن أعادتِ الإدارةُ إلزامَ الوثائقِ (سياسةُ 2026-11-02: لا وثائقَ مطلوبةً) — وعندَها يرفعُ السائقُ وثائقَهُ منَ التطبيقِ وتُعتمَدُ من صفحةِ السائقِ (قسمُ الوثائقِ) قبلَ التوثيق.",
  NOTE_REQUIRED:
    "رُفضَ الرفضُ: اكتبْ سببَ القرارِ — السائقُ يراهُ في تطبيقِهِ ولا يُصلِحُ ما لا يعرفُهُ (ADR 0302).",
  NOT_ADMIN: "هذا الحسابُ لا يملكُ صلاحيةَ التوثيق.",
  DRIVER_NOT_FOUND: "لا سائقَ بهذا المعرّف.",
  INVALID_STATUS: "حالةُ التوثيقِ غيرُ صالحة.",
};

/** نتيجةُ التوثيقِ كما تُعرَضُ للمسؤولِ بعدَ التحويل. الرمزُ المجهولُ «تعذّر» لا صدى. */
export function verificationNotice(code: string): {
  readonly kind: "ok" | "error";
  readonly text: string;
} {
  const text = VERIFICATION_NOTICE[code];
  if (text === undefined) return { kind: "error", text: "تعذّرَ حفظُ حالةِ التوثيق. أعدِ المحاولة." };
  return { kind: code === "ok" ? "ok" : "error", text };
}

export interface DriverSubscription {
  readonly plan: string;
  readonly status: string;
  readonly trialEndsAt: string | null;
  readonly currentPeriodEnd: string | null;
}

export interface DriverRow {
  readonly driverId: string;
  readonly userId: string;
  readonly fullName: string | null;
  readonly telegramId: string;
  readonly phone: string | null;
  readonly cityCode: string;
  readonly verificationStatus: string;
  readonly isBlocked: boolean;
  readonly isAvailable: boolean;
  readonly ratingAverage: number | null;
  readonly ratingCount: number;
  readonly services: readonly string[];
  readonly subscription: DriverSubscription | null;
  readonly completedOrders: number;
  readonly registeredAt: string;
}

export interface CityOption {
  readonly id: string;
  readonly code: string;
  readonly nameAr: string;
}

export interface DriversFilters {
  readonly cityId: string | null;
  readonly verification: string | null;
  readonly query: string | null;
}

export interface DriversPageData {
  readonly rows: readonly DriverRow[];
  readonly cities: readonly CityOption[];
  readonly filters: DriversFilters;
  readonly csrfToken: string;
  readonly total: number;
  readonly limit: number;
  /** WR-50: «فتح محادثة» — غيابُه = الصفحةُ كما كانت. */
  readonly contact?: ContactOptions;
  /**
   * WR-56 — عددُ السائقين «بانتظار التوثيق» غيرِ المحظورين (في المدينةِ المختارةِ إن وُجدت).
   * غيابُه = لا قسمَ للتوثيقِ الجماعيّ.
   */
  readonly pendingCount?: number;
}

/**
 * WR-56 (ADR 0318) — نتيجةُ «توثيقِ الجميع» كما تُعرَضُ بعدَ التحويل. العدّاداتُ تأتي من
 * الاستعلامِ نصّاً فتُقرأُ أرقاماً صحيحةً غيرَ سالبةٍ وإلّا فصفر؛ والرمزُ المجهولُ «تعذّر».
 */
export function bulkVerificationNotice(input: {
  readonly code: string;
  readonly verified?: string | undefined;
  readonly incompleteDocuments?: string | undefined;
  readonly failed?: string | undefined;
  readonly remaining?: string | undefined;
}): { readonly kind: "ok" | "error"; readonly text: string } {
  if (input.code === "NOT_ADMIN") {
    return { kind: "error", text: "هذا الحسابُ لا يملكُ صلاحيةَ التوثيق." };
  }
  if (input.code !== "ok") {
    return { kind: "error", text: "تعذّرَ التوثيقُ الجماعيّ. أعدِ المحاولة." };
  }
  const n = (value: string | undefined): number => {
    const parsed = value === undefined ? 0 : Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  const verified = n(input.verified);
  const docs = n(input.incompleteDocuments);
  const failed = n(input.failed);
  const remaining = n(input.remaining);
  const parts: string[] = [
    verified === 0
      ? "لم يُوثَّق أيُّ سائق — لا أحدَ بانتظارِ التوثيق."
      : `تمّ التوثيقُ الجماعيّ — عددُ السائقين الموثَّقين: ${formatNumber(verified)}. يبدأُ الشهرُ المجانيُّ تلقائيّاً لمن لا اشتراكَ له.`,
  ];
  if (docs > 0) parts.push(`لم يُوثَّق لنقصِ وثائقَ تُلزِمُهم بها مدينتُهم: ${formatNumber(docs)}.`);
  if (failed > 0) parts.push(`تعذّرَ توثيقُهم: ${formatNumber(failed)}.`);
  if (remaining > 0)
    parts.push(`بقيَ بانتظارِ التوثيق: ${formatNumber(remaining)} — اضغطِ الزرَّ مرّةً أخرى.`);
  return { kind: docs + failed > 0 && verified === 0 ? "error" : "ok", text: parts.join(" ") };
}

/** WR-56 — قسمُ «التوثيقِ الجماعيّ» أعلى القائمة: زرٌّ بعددِ من سيُوثَّقون، وتأكيدٌ قبلَ الإرسال. */
function bulkVerifySection(data: DriversPageData): string {
  if (data.pendingCount === undefined) return "";
  const cityName =
    data.filters.cityId === null
      ? null
      : (data.cities.find((city) => city.id === data.filters.cityId)?.nameAr ?? null);
  const scope = cityName === null ? "" : ` في ${cityName}`;
  if (data.pendingCount === 0) {
    return section(
      "التوثيق الجماعي",
      `<p class="card-hint">لا يوجد سائقون بانتظار التوثيق${escapeHtml(scope)} الآن.</p>`,
    );
  }
  const count = formatNumber(data.pendingCount);
  const city =
    data.filters.cityId === null
      ? ""
      : `\n  <input type="hidden" name="city" value="${escapeHtml(data.filters.cityId)}">`;
  return section(
    "التوثيق الجماعي",
    `<form class="inline" method="post" action="/admin/drivers/verify-pending" data-confirm="${escapeHtml(
      `توثيقُ جميعِ السائقين بانتظار التوثيق${scope} (${count}) دفعةً واحدة؟`,
    )}">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken)}">${city}
  <button type="submit">${escapeHtml(`توثيق جميع السائقين غير الموثَّقين (${count})`)}</button>
</form>`,
    `بانتظار التوثيق${scope}: ${count}. يشملُ الزرُّ «بانتظار التوثيق» وحدَهم: المرفوضون والمعلَّقون والمحظورون لا يُمسّون، ولكلِّ سائقٍ سطرُه في سجلِّ التدقيق.`,
  );
}

const VERIFICATION_LABEL: Readonly<Record<string, string>> = {
  pending: "بانتظار التوثيق",
  verified: "موثَّق",
  rejected: "مرفوض",
  suspended: "معلَّق",
};

const VERIFICATION_TONE: Readonly<Record<string, BadgeTone>> = {
  pending: "warn",
  verified: "ok",
  rejected: "bad",
  suspended: "bad",
};

const SUBSCRIPTION_LABEL: Readonly<Record<string, string>> = {
  trialing: "شهر مجاني",
  active: "فعّال",
  expired: "منتهٍ",
  cancelled: "ملغى",
};

const SUBSCRIPTION_TONE: Readonly<Record<string, BadgeTone>> = {
  trialing: "warn",
  active: "ok",
  expired: "muted",
  cancelled: "muted",
};

const PLAN_LABEL: Readonly<Record<string, string>> = {
  transport: "مشاوير",
  delivery: "توصيل",
  both: "الخدمتان",
};

const SERVICE_LABEL: Readonly<Record<string, string>> = {
  transport: "مشاوير",
  delivery: "توصيل",
};

function subscriptionCell(subscription: DriverSubscription | null): string {
  if (subscription === null) return badge("بلا اشتراك", "muted");
  const status = badge(
    SUBSCRIPTION_LABEL[subscription.status] ?? subscription.status,
    SUBSCRIPTION_TONE[subscription.status] ?? "muted",
  );
  const plan = escapeHtml(PLAN_LABEL[subscription.plan] ?? subscription.plan);
  const until = subscription.currentPeriodEnd ?? subscription.trialEndsAt;
  const untilText =
    until === null ? "" : `<div class="card-hint">حتى ${escapeHtml(formatDateTime(until))}</div>`;
  return `${status} <span>${plan}</span>${untilText}`;
}

function actionsCell(row: DriverRow, csrfToken: string, contact?: ContactOptions): string {
  const csrf = `<input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}">`;
  const nextVerification = row.verificationStatus === "verified" ? "suspended" : "verified";
  const verificationLabel = row.verificationStatus === "verified" ? "تعليق" : "توثيق";

  const suspends = nextVerification === "suspended";
  const name = row.fullName ?? row.telegramId;
  return `${contactLink(contact, row.userId)}<form class="inline" method="post"${
    suspends ? ` data-confirm="${escapeHtml(`تعليقُ توثيقِ «${name}»؟`)}"` : ""
  } action="/admin/drivers/${escapeHtml(row.driverId)}/verification">
  ${csrf}
  <input type="hidden" name="status" value="${escapeHtml(nextVerification)}">
  <button type="submit"${suspends ? ' class="danger"' : ""}>${escapeHtml(verificationLabel)}</button>
</form>
<form class="inline" method="post"${
    row.isBlocked ? "" : ` data-confirm="${escapeHtml(`حظرُ حسابِ «${name}»؟`)}"`
  } action="/admin/users/${escapeHtml(row.userId)}/blocked">
  ${csrf}
  <input type="hidden" name="blocked" value="${row.isBlocked ? "0" : "1"}">
  <button class="${row.isBlocked ? "ghost" : "danger"}" type="submit">${row.isBlocked ? "رفع الحظر" : "حظر"}</button>
</form>`;
}

export function renderDriversPage(data: DriversPageData): string {
  const cityOptions = data.cities
    .map(
      (city) =>
        `<option value="${escapeHtml(city.id)}"${
          data.filters.cityId === city.id ? " selected" : ""
        }>${escapeHtml(city.nameAr)}</option>`,
    )
    .join("");

  const verificationOptions = Object.entries(VERIFICATION_LABEL)
    .map(
      ([value, label]) =>
        `<option value="${escapeHtml(value)}"${
          data.filters.verification === value ? " selected" : ""
        }>${escapeHtml(label)}</option>`,
    )
    .join("");

  const filters = `<form class="filters" method="get" action="/admin/drivers">
  <label>المدينة
    <select name="city">
      <option value="">كل المدن</option>${cityOptions}
    </select>
  </label>
  <label>حالة التوثيق
    <select name="verification">
      <option value="">كل الحالات</option>${verificationOptions}
    </select>
  </label>
  <label>بحث
    <input type="search" name="q" value="${escapeHtml(data.filters.query ?? "")}"
           placeholder="اسم أو جوال أو معرّف تلغرام">
  </label>
  <button type="submit">تطبيق</button>
</form>`;

  const rows = data.rows.map((row) => [
    // الاسم رابطٌ لا نصّ: القائمة تعرض عشرة أعمدة، ومراجعة سائق قبل توثيقه تحتاج
    // ملفّه كاملاً لا عمودين منه. وبلا رابط من هنا تبقى صفحة التفاصيل موجودة ولا يصلها أحد.
    `<div><a href="/admin/drivers/${escapeHtml(row.driverId)}">${escapeHtml(
      row.fullName ?? "بلا اسم",
    )}</a></div>
     <div class="card-hint mono">${escapeHtml(row.telegramId)}${
       row.phone === null ? "" : ` · ${escapeHtml(row.phone)}`
     }</div>`,
    `<span class="mono">${escapeHtml(row.cityCode)}</span>`,
    badge(
      VERIFICATION_LABEL[row.verificationStatus] ?? row.verificationStatus,
      VERIFICATION_TONE[row.verificationStatus] ?? "muted",
    ) + (row.isBlocked ? ` ${badge("محظور", "bad")}` : ""),
    row.services.length === 0
      ? EMPTY_CELL
      : row.services.map((s) => escapeHtml(SERVICE_LABEL[s] ?? s)).join(" · "),
    subscriptionCell(row.subscription),
    row.isAvailable ? badge("متاح", "ok") : badge("غير متاح", "muted"),
    row.ratingAverage === null
      ? EMPTY_CELL
      : `${formatStars(row.ratingAverage)} <span class="card-hint">${formatNumber(
          row.ratingAverage,
        )} (${formatNumber(row.ratingCount)})</span>`,
    formatNumber(row.completedOrders),
    formatDateTime(row.registeredAt),
    actionsCell(row, data.csrfToken, data.contact),
  ]);

  const note =
    data.total > data.rows.length
      ? `يُعرض ${formatNumber(data.rows.length)} من ${formatNumber(
          data.total,
        )} — ضيِّق البحث لرؤية البقية.`
      : `${formatNumber(data.total)} سائقاً.`;

  return `<h1>السائقون</h1>
${filters}
${bulkVerifySection(data)}
${section(
  "القائمة",
  table({
    headers: [
      "السائق",
      "المدينة",
      "التوثيق",
      "الخدمات",
      "الاشتراك",
      "الإتاحة",
      "التقييم",
      "رحلات مكتملة",
      "مسجَّل منذ",
      "إجراءات",
    ],
    rows,
    emptyText: "لا سائق يطابق هذا الفلتر.",
  }),
  note,
)}`;
}
