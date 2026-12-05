/**
 * الغرض: `WR-58` (ADR 0320) — صفحةُ الزوّار: كم زارَنا هذا الشهرَ في الموقعِ
 *   (`app.waslareev.dpdns.org`، ولو لم يدخلْ بوتاً) وفي البوتاتِ الثلاثةِ (الراكبُ والسائقُ
 *   والشركاء)، مع تبديلِ الأشهرِ وتفصيلٍ يوميّ.
 *   و`WR-59` (ADR 0321): «من أين زارونا» — زوّارُ الموقعِ حسبَ الدولةِ والمدينة.
 * الحالة: منفّذ فعلياً — 2026-11-22.
 * ينتمي إلى: apps/admin-dashboard/pages
 * يستخدمه: apps/gateway/src/routes/admin-ui.ts
 */

import type {
  ChannelMonth,
  VisitChannel,
  VisitDay,
  VisitMonthReport,
  VisitPlaceCountry,
} from "../../../../packages/application/visits/visitor-counts.ts";
import { UNKNOWN_COUNTRY } from "../../../../packages/application/visits/visitor-counts.ts";
import { formatNumber } from "../format.ts";
import { escapeHtml, metricCard, section, stateBlock, table } from "../layout.ts";

export const VISIT_CHANNEL_LABELS: Readonly<Record<VisitChannel, string>> = {
  "site:start": "صفحة البدء",
  "site:app": "التطبيق المصغّر",
  "site:partner": "لوحة الشركاء",
  "bot:rider": "بوت الراكب",
  "bot:driver": "بوت السائق",
  "bot:partners": "بوت الشركاء",
};

const MONTH_NAMES = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

/** «نوفمبر 2026» من `2026-11`. */
export function monthLabel(month: string): string {
  const [year = "", mon = "1"] = month.split("-");
  return `${MONTH_NAMES[Number(mon) - 1] ?? mon} ${year}`;
}

/** يومُ بدءِ عدِّ الأماكن (نشرُ WR-59) — ما قبلَه لا مكانَ له. */
export const PLACES_SINCE = "2026-11-22";

/** أسماءُ المدنِ الأكثرِ وروداً بالعربيّة؛ وما سواها يُعرَضُ كما أرسلَته الحافّة. */
const CITY_NAMES_AR: Readonly<Record<string, string>> = {
  jeddah: "جدة",
  riyadh: "الرياض",
  mecca: "مكة المكرمة",
  makkah: "مكة المكرمة",
  medina: "المدينة المنورة",
  "al madinah": "المدينة المنورة",
  dammam: "الدمام",
  khobar: "الخبر",
  "al khobar": "الخبر",
  dhahran: "الظهران",
  "al hofuf": "الهفوف",
  hofuf: "الهفوف",
  "al jubayl": "الجبيل",
  jubail: "الجبيل",
  taif: "الطائف",
  tabuk: "تبوك",
  abha: "أبها",
  "khamis mushait": "خميس مشيط",
  buraydah: "بريدة",
  buraidah: "بريدة",
  unaizah: "عنيزة",
  hail: "حائل",
  "ha'il": "حائل",
  jazan: "جازان",
  jizan: "جازان",
  najran: "نجران",
  "al bahah": "الباحة",
  yanbu: "ينبع",
  rabigh: "رابغ",
  qatif: "القطيف",
  "al qatif": "القطيف",
  arar: "عرعر",
  sakaka: "سكاكا",
  "al kharj": "الخرج",
  cairo: "القاهرة",
  giza: "الجيزة",
  alexandria: "الإسكندرية",
  dubai: "دبي",
  "abu dhabi": "أبوظبي",
  sharjah: "الشارقة",
  "kuwait city": "مدينة الكويت",
  doha: "الدوحة",
  manama: "المنامة",
  muscat: "مسقط",
  amman: "عمّان",
  baghdad: "بغداد",
  beirut: "بيروت",
  damascus: "دمشق",
  "sana'a": "صنعاء",
  sanaa: "صنعاء",
  khartoum: "الخرطوم",
  casablanca: "الدار البيضاء",
  rabat: "الرباط",
  tunis: "تونس",
  algiers: "الجزائر",
  istanbul: "إسطنبول",
  london: "لندن",
  karachi: "كراتشي",
  lahore: "لاهور",
  dhaka: "دكا",
  "new delhi": "نيودلهي",
  mumbai: "مومباي",
  jakarta: "جاكرتا",
  manila: "مانيلا",
};

export function cityLabel(city: string): string {
  return CITY_NAMES_AR[city.trim().toLowerCase()] ?? city;
}

const REGION_NAMES = new Intl.DisplayNames(["ar"], { type: "region", fallback: "code" });

export function countryLabel(code: string): string {
  if (code === UNKNOWN_COUNTRY) return "غير معروف";
  try {
    return REGION_NAMES.of(code) ?? code;
  } catch {
    return code;
  }
}

/** أبرزُ المدنِ في البلد: «جدة 5، الرياض 3» وما زادَ يُجمَعُ في «و4 مدن أخرى». */
const TOP_CITIES = 8;

function citiesCell(row: VisitPlaceCountry): string {
  if (row.cities.length === 0) return "—";
  const shown = row.cities
    .slice(0, TOP_CITIES)
    .map(
      (c) =>
        `<span class="place">${escapeHtml(cityLabel(c.city))}\u00a0${formatNumber(c.uniqueVisitors)}</span>`,
    )
    .join("، ");
  const rest = row.cities.length - TOP_CITIES;
  return rest > 0 ? `${shown}، و${formatNumber(rest)} مدن أخرى` : shown;
}

export interface VisitorsPageData {
  readonly month: string;
  readonly previousMonth: string;
  readonly nextMonth: string | null;
  /** الأشهرُ المتاحةُ في القائمة (ذاتُ العدِّ والشهرُ الحاليُّ)، من الأحدث. */
  readonly months: readonly string[];
  /** `null` = المخزنُ غيرُ متاحٍ (لا Redis أو تعذّرت القراءة). */
  readonly report: VisitMonthReport | null;
}

function channelOf(report: VisitMonthReport, channel: VisitChannel): ChannelMonth | undefined {
  return report.channels.find((row) => row.channel === channel);
}

/** «22 نوفمبر» من `2026-11-22`. */
function dayLabel(day: string): string {
  const name = MONTH_NAMES[Number(day.slice(5, 7)) - 1] ?? "";
  return `${Number(day.slice(8, 10))}\u00a0${name}`;
}

export function renderVisitorsPage(data: VisitorsPageData): string {
  const options = data.months
    .map(
      (month) =>
        `<option value="${escapeHtml(month)}"${month === data.month ? " selected" : ""}>${escapeHtml(
          monthLabel(month),
        )}</option>`,
    )
    .join("");
  const nav = `<form class="filters" method="get" action="/admin/visitors">
  <a href="/admin/visitors?month=${escapeHtml(data.previousMonth)}">الشهر السابق</a>
  <label>الشهر
    <select name="month">${options}</select>
  </label>
  <button type="submit">عرض</button>
  ${
    data.nextMonth === null
      ? ""
      : `<a href="/admin/visitors?month=${escapeHtml(data.nextMonth)}">الشهر التالي</a>`
  }
</form>`;

  const heading = `<h1>الزوار — ${escapeHtml(monthLabel(data.month))}</h1>`;
  if (data.report === null) {
    return `${heading}
${nav}
${stateBlock("error", "تعذّر قراءة عدّادات الزوار الآن. أعد المحاولة بعد قليل.")}`;
  }
  const report = data.report;

  const channelCard = (row: ChannelMonth) =>
    metricCard(
      VISIT_CHANNEL_LABELS[row.channel],
      formatNumber(row.uniqueVisitors),
      `${formatNumber(row.views)} زيارة · ${formatNumber(row.newVisitors)} جديد`,
    );
  const groupCards = (prefix: "site:" | "bot:", label: string, unique: number, fresh: number) =>
    [
      metricCard(label, formatNumber(unique), `منهم ${formatNumber(fresh)} جديد هذا الشهر`),
      ...report.channels.filter((row) => row.channel.startsWith(prefix)).map(channelCard),
    ].join("");
  const siteCards = groupCards("site:", "كل زوار الموقع", report.siteUnique, report.siteNew);
  const botCards = groupCards("bot:", "كل زوار البوتات", report.botsUnique, report.botsNew);

  const summaryRows = report.channels.map((row) => [
    escapeHtml(VISIT_CHANNEL_LABELS[row.channel]),
    formatNumber(row.uniqueVisitors),
    formatNumber(row.newVisitors),
    formatNumber(row.views),
  ]);

  const cell = (days: readonly VisitDay[] | undefined, index: number) =>
    formatNumber(days?.[index]?.uniqueVisitors ?? 0);
  const rider = channelOf(report, "bot:rider")?.days;
  const driver = channelOf(report, "bot:driver")?.days;
  const partners = channelOf(report, "bot:partners")?.days;
  const dailyRows = report.siteDays
    .map((day, index) => ({ day, index }))
    .filter(({ day, index }) => day.views > 0 || (report.botsDays[index]?.views ?? 0) > 0)
    .reverse()
    .map(({ day, index }) => [
      escapeHtml(dayLabel(day.day)),
      formatNumber(day.uniqueVisitors),
      formatNumber(day.views),
      cell(rider, index),
      cell(driver, index),
      cell(partners, index),
    ]);

  const placedTotal = report.places.reduce((sum, row) => sum + row.uniqueVisitors, 0);
  const placeRows = report.places.map((row) => [
    escapeHtml(countryLabel(row.country)),
    formatNumber(row.uniqueVisitors),
    `${formatNumber(placedTotal === 0 ? 0 : Math.round((row.uniqueVisitors / placedTotal) * 100))}%`,
    citiesCell(row),
  ]);
  const placesSinceLabel = `${Number(PLACES_SINCE.slice(8, 10))} ${monthLabel(PLACES_SINCE.slice(0, 7))}`;
  const placesEmpty =
    data.month < PLACES_SINCE.slice(0, 7)
      ? `بدأ عدّ أماكن الزوار في ${placesSinceLabel}، فلا توزيع لهذا الشهر.`
      : "لا زيارات بمكان معروف في هذا الشهر بعد.";

  return `${heading}
${nav}
${section(
  "زوار الموقع",
  `<div class="cards">${siteCards}</div>`,
  "كل من فتح صفحة من الموقع ولو لم يدخل أي بوت. الزواحف ومعاينات الروابط مستبعدة.",
)}
${section(
  "زوار البوتات",
  `<div class="cards">${botCards}</div>`,
  "كل من راسل البوت أو ضغط زراً فيه.",
)}
${section(
  "من أين زارونا",
  table({
    headers: ["الدولة", "زوار الموقع", "النسبة", "المدن"],
    rows: placeRows,
    emptyText: placesEmpty,
  }),
  `زوار الموقع الفريدون حسب الدولة والمدينة كما تقدّرها Cloudflare من عنوان الاتصال، منذ ${placesSinceLabel}. تيليجرام لا يرسل موقع مستخدمي البوتات، فالتوزيع للموقع فقط.`,
)}
${section(
  "ملخّص القنوات",
  table({
    headers: ["القناة", "زوار فريدون", "زوار جدد", "الزيارات"],
    rows: summaryRows,
    emptyText: "لا زيارات في هذا الشهر.",
  }),
  "الزائر الفريد يُعدّ مرة واحدة في الشهر مهما تكرّرت زيارته، والجديد من لم يُرَ في أي شهر قبله.",
)}
${section(
  "الزوار يوماً بيوم",
  table({
    headers: ["اليوم", "زوار الموقع", "زيارات الموقع", "بوت الراكب", "بوت السائق", "بوت الشركاء"],
    rows: dailyRows,
    emptyText: "لا زيارات مسجّلة في هذا الشهر.",
  }),
  "الأعداد تقديرية بدقّة نحو 99% ولا تُحفظ فيها هوية أحد. اليوم بتوقيت الرياض.",
)}`;
}
