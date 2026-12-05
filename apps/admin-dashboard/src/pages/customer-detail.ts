/**
 * الغرض: `WR-49` — صفحةُ عميلٍ واحدٍ (راكبٍ أو صاحبِ طلبِ توصيل): ملفُّه كاملاً، وحصيلةُ
 *   طلباتِه، والتقييمانِ في الاتّجاهَينِ — تقييمُ السائقينَ له وتقييمُه هو للسائقين —
 *   وأحدثُ طلباتِه وتذاكرِه ومَن أحالَه، في شاشةٍ واحدةٍ كما صفحةُ السائق.
 * الحالة: منفّذ فعلياً — أمرُ المالكِ 2026-11-11 (WR-49).
 * ينتمي إلى: apps/admin-dashboard/pages
 * يُتوقع أن يستخدمه لاحقاً: apps/gateway/src/routes/admin-ui.ts
 * ملاحظات مستقبلية: الفعلُ الوحيدُ هنا الحظرُ/رفعُه عبرَ المسارِ العامِّ القائم
 *   (`/admin/users/:id/blocked`) — لا فعلَ جديداً بلا دالّةِ قاعدةٍ ذرّيّةٍ وتدقيق.
 */

import { EMPTY_CELL, formatAge, formatDateTime, formatNumber, formatStars } from "../format.ts";
import { type BadgeTone, badge, escapeHtml, metricCard, section, table } from "../layout.ts";
import { type ContactOptions, contactSection } from "./contact.ts";

/** حدّ الانحراف بين المتوسّط المخزَّن والمحسوب الذي يستحق تنبيهاً معروضاً. */
const RATING_DRIFT_EPSILON = 0.01;

/** صفُّ عميلٍ في القائمة — وهو أيضاً رأسُ ملفِّه في صفحتِه. */
export interface CustomerRow {
  readonly riderId: string;
  readonly userId: string;
  readonly fullName: string | null;
  readonly telegramId: string;
  readonly telegramUsername: string | null;
  readonly phone: string | null;
  readonly cityCode: string;
  readonly isBlocked: boolean;
  readonly isErased: boolean;
  readonly alsoDriver: boolean;
  /** متوسّطُ تقييمِ السائقينَ له — محسوبٌ الآنَ بلا المُعلَّم. */
  readonly ratingAverage: number | null;
  readonly ratingCount: number;
  /** متوسّطُ ما أعطاه هو للسائقين. */
  readonly givenAverage: number | null;
  readonly givenCount: number;
  readonly totalOrders: number;
  readonly completedOrders: number;
  readonly cancelledOrders: number;
  readonly lastOrderAt: string | null;
  readonly registeredAt: string;
}

export interface CustomerReferral {
  readonly marketerName: string;
  readonly code: string;
  readonly source: string;
  readonly status: string;
  readonly attributedAt: string;
}

export interface CustomerProfile extends CustomerRow {
  readonly languageCode: string;
  readonly cityNameAr: string;
  /** إن كان للحسابِ نفسِه ملفُّ سائقٍ — رابطٌ إليه. */
  readonly driverId: string | null;
  readonly storedRatingAverage: number | null;
  readonly storedRatingCount: number;
  readonly flaggedReceived: number;
  readonly activeOrders: number;
  readonly emergencyContactName: string | null;
  readonly emergencyContactPhone: string | null;
  readonly offersNotifications: boolean;
  readonly updatesNotifications: boolean;
  readonly savedPlaces: readonly { readonly kind: string; readonly label: string }[];
  readonly referral: CustomerReferral | null;
}

export interface CustomerOrder {
  readonly orderId: string;
  readonly service: string;
  readonly status: string;
  readonly pickupLabel: string | null;
  readonly dropoffLabel: string | null;
  readonly offerSar: number | null;
  readonly createdAt: string;
  readonly completedAt: string | null;
  readonly cancelledReason: string | null;
  readonly driverId: string | null;
  readonly driverName: string | null;
  readonly starsFromDriver: number | null;
  readonly starsToDriver: number | null;
}

/** تقييمٌ واحدٌ — في أيِّ الاتّجاهَين؛ «السائق» هو الطرفُ الآخرُ دائماً. */
export interface CustomerRating {
  readonly ratingId: string;
  readonly orderId: string;
  readonly stars: number;
  readonly comment: string | null;
  readonly tags: readonly string[];
  readonly isFlagged: boolean;
  readonly createdAt: string;
  readonly driverId: string | null;
  readonly driverName: string | null;
}

export interface CustomerTicket {
  readonly ticketId: string;
  readonly type: string;
  readonly status: string;
  readonly message: string;
  readonly orderId: string | null;
  readonly createdAt: string;
  readonly resolution: string | null;
}

export interface CustomerDetail {
  readonly profile: CustomerProfile;
  readonly orders: readonly CustomerOrder[];
  readonly ratingsReceived: readonly CustomerRating[];
  readonly ratingsGiven: readonly CustomerRating[];
  readonly tickets: readonly CustomerTicket[];
}

export interface CustomerDetailData extends CustomerDetail {
  readonly csrfToken: string;
  /** WR-50: «فتح محادثة» ونموذجُ الإرسال — غيابُه = الصفحةُ كما كانت. */
  readonly contact?: ContactOptions;
  readonly now: Date;
  readonly ordersLimit: number;
  readonly ratingsLimit: number;
  readonly ticketsLimit: number;
}

export const SERVICE_LABEL: Readonly<Record<string, string>> = {
  transport: "مشوار",
  delivery: "توصيل",
};

export const ORDER_STATUS_LABEL: Readonly<Record<string, string>> = {
  searching: "يبحث عن سائق",
  matched: "أُسنِد لسائق",
  in_progress: "جارٍ",
  completed: "مكتمل",
  cancelled: "ملغى",
  failed: "تعذّر",
  scheduled: "مجدول",
};

const ORDER_STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  searching: "warn",
  matched: "warn",
  in_progress: "warn",
  completed: "ok",
  cancelled: "muted",
  failed: "bad",
  scheduled: "muted",
};

/** وسومُ التقييمِ كما يختارُها المُقيِّمُ في البوت — والمجهولُ يُعرَضُ كما هو. */
export const RATING_TAG_LABEL: Readonly<Record<string, string>> = {
  cleanliness: "النظافة",
  politeness: "الأدب",
  route_adherence: "الالتزام بالمسار",
  punctuality: "الالتزام بالوقت",
  driving_safety: "القيادة الآمنة",
  vehicle_condition: "حالة السيارة",
};

const TICKET_TYPE_LABEL: Readonly<Record<string, string>> = {
  subscription: "اشتراك",
  ride_dispute: "نزاع رحلة",
  lost_item: "مفقودات",
  driver_conduct: "سلوك سائق",
  app_problem: "مشكلة تطبيق",
  other: "أخرى",
  deduction: "خصم",
  rider_conduct: "سلوك راكب",
  vehicle: "مركبة",
};

const TICKET_STATUS_LABEL: Readonly<Record<string, string>> = {
  open: "مفتوحة",
  claimed: "مُستلَمة",
  resolved: "مُغلَقة",
  rejected: "مرفوضة",
};

const TICKET_STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  open: "bad",
  claimed: "warn",
  resolved: "ok",
  rejected: "muted",
};

const LANGUAGE_LABEL: Readonly<Record<string, string>> = {
  ar: "العربية",
  en: "الإنجليزية",
  ur: "الأردية",
};

const PLACE_KIND_LABEL: Readonly<Record<string, string>> = {
  home: "المنزل",
  work: "العمل",
  other: "أخرى",
};

const REFERRAL_SOURCE_LABEL: Readonly<Record<string, string>> = {
  landing: "صفحة الهبوط",
  bot_driver: "بوت السائق",
  bot_rider: "بوت العميل",
  miniapp_direct: "التطبيق المصغّر",
  bot_partners: "بوت الشركاء",
};

const REFERRAL_STATUS_LABEL: Readonly<Record<string, string>> = {
  active: "فعّال",
  reassigned: "صُحِّح",
  removed: "أُزيل",
};

/** نجومٌ ورقمٌ وعددٌ — أو «لا تقييم» صريحةً لا شَرطةً تُقرأ صفراً. */
export function starsCell(average: number | null, count: number): string {
  if (average === null || count === 0) return `<span class="card-hint">لا تقييم</span>`;
  return `${formatStars(average)} <span class="card-hint">${formatNumber(
    Math.round(average * 100) / 100,
  )} (${formatNumber(count)})</span>`;
}

export function tagsText(tags: readonly string[]): string {
  if (tags.length === 0) return EMPTY_CELL;
  return tags.map((tag) => escapeHtml(RATING_TAG_LABEL[tag] ?? tag)).join(" · ");
}

function driverLink(driverId: string | null, driverName: string | null): string {
  const name = escapeHtml(driverName ?? "سائق بلا اسم");
  if (driverId === null) return driverName === null ? EMPTY_CELL : name;
  return `<a href="/admin/drivers/${escapeHtml(driverId)}">${name}</a>`;
}

function ratingRows(ratings: readonly CustomerRating[], now: Date): readonly (readonly string[])[] {
  return ratings.map((rating) => [
    `${formatStars(rating.stars)} <span class="card-hint">${formatNumber(rating.stars)}</span>${
      rating.isFlagged ? ` ${badge("مُعلَّم كمسيء", "bad")}` : ""
    }`,
    driverLink(rating.driverId, rating.driverName),
    tagsText(rating.tags),
    rating.comment === null || rating.comment.trim() === ""
      ? EMPTY_CELL
      : escapeHtml(rating.comment),
    `<span class="mono">${escapeHtml(rating.orderId.slice(0, 8))}</span>`,
    `${escapeHtml(formatDateTime(rating.createdAt))}<div class="card-hint">${escapeHtml(
      formatAge(rating.createdAt, now),
    )}</div>`,
  ]);
}

function ratingNote(profile: CustomerProfile): string {
  const stored = profile.storedRatingAverage;
  const live = profile.ratingAverage;
  if (stored === null && live === null) return "لم يقيّمه أيُّ سائقٍ بعد.";
  if (stored === null || live === null || Math.abs(stored - live) > RATING_DRIFT_EPSILON) {
    return "المتوسّطُ المخزَّنُ في ملفِّ العميلِ يخالفُ المحسوبَ الآن — تُصحِّحُه مهمّةُ إعادةِ الحسابِ الدوريّة.";
  }
  return "المخزَّنُ يطابقُ المحسوب. التقييمُ المُعلَّمُ كمسيءٍ مستثنى من المتوسّط.";
}

function yesNo(value: boolean): string {
  return value ? badge("مفعّل", "ok") : badge("موقوف", "muted");
}

function fieldRows(profile: CustomerProfile, now: Date): readonly (readonly string[])[] {
  const text = (value: string | null) =>
    value === null || value.trim() === "" ? EMPTY_CELL : escapeHtml(value);
  return [
    ["الاسم", text(profile.fullName)],
    [
      "الجوال",
      profile.phone === null
        ? EMPTY_CELL
        : `<span class="mono">${escapeHtml(profile.phone)}</span>`,
    ],
    ["معرّف تلغرام", `<span class="mono">${escapeHtml(profile.telegramId)}</span>`],
    [
      "اسم المستخدم",
      profile.telegramUsername === null
        ? EMPTY_CELL
        : `<span class="mono">@${escapeHtml(profile.telegramUsername)}</span>`,
    ],
    [
      "المدينة",
      `${escapeHtml(profile.cityNameAr)} <span class="mono">${escapeHtml(profile.cityCode)}</span>`,
    ],
    ["اللغة", escapeHtml(LANGUAGE_LABEL[profile.languageCode] ?? profile.languageCode)],
    [
      "الحالة",
      [
        profile.isBlocked ? badge("محظور", "bad") : badge("نشط", "ok"),
        profile.isErased ? badge("بياناتُه ممسوحة", "muted") : "",
        profile.alsoDriver ? badge("سائقٌ أيضاً", "warn") : "",
      ]
        .filter((part) => part !== "")
        .join(" "),
    ],
    [
      "ملفّ السائق",
      profile.driverId === null
        ? EMPTY_CELL
        : `<a href="/admin/drivers/${escapeHtml(profile.driverId)}">فتح ملفّه كسائق</a>`,
    ],
    [
      "جهة الطوارئ",
      profile.emergencyContactName === null && profile.emergencyContactPhone === null
        ? EMPTY_CELL
        : `${text(profile.emergencyContactName)} <span class="mono">${text(
            profile.emergencyContactPhone,
          )}</span>`,
    ],
    ["إشعارات العروض", yesNo(profile.offersNotifications)],
    ["إشعارات التحديثات", yesNo(profile.updatesNotifications)],
    [
      "الأماكن المحفوظة",
      profile.savedPlaces.length === 0
        ? EMPTY_CELL
        : profile.savedPlaces
            .map(
              (place) =>
                `${escapeHtml(PLACE_KIND_LABEL[place.kind] ?? place.kind)}: ${escapeHtml(place.label)}`,
            )
            .join(" · "),
    ],
    [
      "أُحيل عبر",
      profile.referral === null
        ? EMPTY_CELL
        : `${escapeHtml(profile.referral.marketerName)} <span class="mono">${escapeHtml(
            profile.referral.code,
          )}</span> <span class="card-hint">${escapeHtml(
            REFERRAL_SOURCE_LABEL[profile.referral.source] ?? profile.referral.source,
          )} · ${escapeHtml(
            REFERRAL_STATUS_LABEL[profile.referral.status] ?? profile.referral.status,
          )} · ${escapeHtml(formatDateTime(profile.referral.attributedAt))}</span>`,
    ],
    [
      "مسجَّل منذ",
      `${escapeHtml(formatDateTime(profile.registeredAt))}<div class="card-hint">${escapeHtml(
        formatAge(profile.registeredAt, now),
      )}</div>`,
    ],
    [
      "آخر طلب",
      profile.lastOrderAt === null
        ? EMPTY_CELL
        : `${escapeHtml(formatDateTime(profile.lastOrderAt))}<div class="card-hint">${escapeHtml(
            formatAge(profile.lastOrderAt, now),
          )}</div>`,
    ],
  ];
}

function actions(profile: CustomerProfile, csrfToken: string): string {
  const name = profile.fullName ?? profile.telegramId;
  return `<form class="inline" method="post"${
    profile.isBlocked ? "" : ` data-confirm="${escapeHtml(`حظرُ حسابِ «${name}»؟`)}"`
  } action="/admin/users/${escapeHtml(profile.userId)}/blocked">
  <input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}">
  <input type="hidden" name="blocked" value="${profile.isBlocked ? "0" : "1"}">
  <input type="hidden" name="back" value="/admin/customers/${escapeHtml(profile.riderId)}">
  <button class="${profile.isBlocked ? "ghost" : "danger"}" type="submit">${
    profile.isBlocked ? "رفع الحظر" : "حظر العميل"
  }</button>
</form>
<p class="card-hint">الحظرُ يمنعُ الحسابَ من الطلبِ ويُسجَّلُ في سجلِّ التدقيق${
    profile.alsoDriver ? " — وهو حسابٌ واحدٌ فيوقفُه سائقاً أيضاً" : ""
  }.</p>`;
}

function limitNote(shown: number, limit: number, label: string, emptyCount: string): string {
  return shown >= limit
    ? `يُعرض أحدث ${formatNumber(limit)} ${label} — قد يكون هناك أقدم منها.`
    : `${formatNumber(shown)} ${emptyCount}.`;
}

export function renderCustomerDetailPage(data: CustomerDetailData): string {
  const profile = data.profile;
  const name = profile.fullName ?? "عميل بلا اسم";

  const orderRows = data.orders.map((order) => [
    `<span class="mono">${escapeHtml(order.orderId.slice(0, 8))}</span>`,
    escapeHtml(SERVICE_LABEL[order.service] ?? order.service),
    badge(
      ORDER_STATUS_LABEL[order.status] ?? order.status,
      ORDER_STATUS_TONE[order.status] ?? "muted",
    ) +
      (order.cancelledReason === null
        ? ""
        : `<div class="card-hint">${escapeHtml(order.cancelledReason)}</div>`),
    order.pickupLabel === null ? EMPTY_CELL : escapeHtml(order.pickupLabel),
    order.dropoffLabel === null ? EMPTY_CELL : escapeHtml(order.dropoffLabel),
    order.offerSar === null ? EMPTY_CELL : `${formatNumber(order.offerSar)} ر.س`,
    driverLink(order.driverId, order.driverName),
    order.starsToDriver === null ? EMPTY_CELL : formatStars(order.starsToDriver),
    order.starsFromDriver === null ? EMPTY_CELL : formatStars(order.starsFromDriver),
    `${escapeHtml(formatDateTime(order.createdAt))}<div class="card-hint">${escapeHtml(
      formatAge(order.createdAt, data.now),
    )}</div>`,
  ]);

  const ticketRows = data.tickets.map((ticket) => [
    escapeHtml(TICKET_TYPE_LABEL[ticket.type] ?? ticket.type),
    badge(
      TICKET_STATUS_LABEL[ticket.status] ?? ticket.status,
      TICKET_STATUS_TONE[ticket.status] ?? "muted",
    ),
    escapeHtml(ticket.message),
    ticket.orderId === null
      ? EMPTY_CELL
      : `<span class="mono">${escapeHtml(ticket.orderId.slice(0, 8))}</span>`,
    `${escapeHtml(formatDateTime(ticket.createdAt))}<div class="card-hint">${escapeHtml(
      formatAge(ticket.createdAt, data.now),
    )}</div>`,
    ticket.resolution === null ? EMPTY_CELL : escapeHtml(ticket.resolution),
  ]);

  const ratingHeaders = ["النجوم", "السائق", "الوسوم", "التعليق", "الطلب", "التاريخ"];

  return `<h1>${escapeHtml(name)}</h1>
<p class="note"><a href="/admin/customers">← عودة إلى قائمة العملاء</a></p>
${contactSection(data.contact, {
  userId: profile.userId,
  name: profile.fullName ?? profile.telegramId,
  back: `/admin/customers/${profile.riderId}`,
  csrfToken: data.csrfToken,
  isErased: profile.isErased,
})}
${section("إجراءات", actions(profile, data.csrfToken))}
${section(
  "التقييمات والحصيلة",
  `<div class="cards">
${metricCard(
  "تقييم السائقين له",
  profile.ratingAverage === null
    ? "—"
    : formatNumber(Math.round(profile.ratingAverage * 100) / 100),
  `${formatNumber(profile.ratingCount)} تقييماً غير مُعلَّم`,
)}
${metricCard(
  "تقييمه للسائقين",
  profile.givenAverage === null ? "—" : formatNumber(Math.round(profile.givenAverage * 100) / 100),
  `${formatNumber(profile.givenCount)} تقييماً أعطاه`,
)}
${metricCard(
  "المتوسّط المخزَّن",
  profile.storedRatingAverage === null ? "—" : formatNumber(profile.storedRatingAverage),
  `${formatNumber(profile.storedRatingCount)} تقييماً`,
)}
${metricCard("تقييمات مُعلَّمة كمسيئة", formatNumber(profile.flaggedReceived), "مستثناة من المتوسّط")}
${metricCard("كل الطلبات", formatNumber(profile.totalOrders))}
${metricCard("مكتملة", formatNumber(profile.completedOrders))}
${metricCard("ملغاة", formatNumber(profile.cancelledOrders))}
${metricCard("جارية الآن", formatNumber(profile.activeOrders))}
</div>`,
  ratingNote(profile),
)}
${section(
  "بيانات العميل",
  table({
    headers: ["الحقل", "القيمة"],
    rows: fieldRows(profile, data.now),
    emptyText: "لا بيانات.",
  }),
)}
${section(
  "تقييم السائقين للعميل",
  table({
    headers: ratingHeaders,
    rows: ratingRows(data.ratingsReceived, data.now),
    emptyText: "لم يقيّم أيُّ سائقٍ هذا العميلَ بعد.",
    caption: "تقييم السائقين للعميل",
  }),
  limitNote(data.ratingsReceived.length, data.ratingsLimit, "تقييماً", "تقييماً من السائقين"),
)}
${section(
  "تقييم العميل للسائقين",
  table({
    headers: ratingHeaders,
    rows: ratingRows(data.ratingsGiven, data.now),
    emptyText: "لم يقيّم هذا العميلُ أيَّ سائقٍ بعد.",
    caption: "تقييم العميل للسائقين",
  }),
  limitNote(data.ratingsGiven.length, data.ratingsLimit, "تقييماً", "تقييماً أعطاه للسائقين"),
)}
${section(
  "أحدث الطلبات",
  table({
    headers: [
      "الطلب",
      "الخدمة",
      "الحالة",
      "من",
      "إلى",
      "العرض",
      "السائق",
      "قيّم السائق",
      "قيّمه السائق",
      "أُنشئ",
    ],
    rows: orderRows,
    emptyText: "لا طلبات لهذا العميل.",
  }),
  limitNote(data.orders.length, data.ordersLimit, "طلباً", "طلباً"),
)}
${section(
  "تذاكر الدعم",
  table({
    headers: ["النوع", "الحالة", "الرسالة", "الطلب", "فُتحت", "الإغلاق"],
    rows: ticketRows,
    emptyText: "لا تذكرة فتحها هذا العميل.",
  }),
  limitNote(data.tickets.length, data.ticketsLimit, "تذكرة", "تذكرة"),
)}`;
}
