/**
 * الغرض: صفحة لوحة الإدارة لمنظومةِ الإحالاتِ والتسويقِ بالعمولةِ — المسوّقونَ
 *   (السائقُ الشريكُ والمستقلُّ) ودفترُ عمولاتِهم والإسناداتُ، معَ قراراتِ
 *   الدفترِ (اعتمادٌ/رفضٌ/مراجعةٌ) والصرفِ النقديِّ اليدويِّ واستبدالِ رصيدِ
 *   الاشتراكِ وتصحيحِ الإسنادِ.
 * الحالة: منفّذ فعلياً — منظومةُ الإحالاتِ (٢٠٢٦-١١-١٠).
 * ينتمي إلى: apps/admin-dashboard/src/pages
 * يُستخدم من: `apps/gateway/src/routes/admin-ui.ts`
 * الحاكم: قرارُ المالكِ ٢٠٢٦-١١-١٠ — لا نظامَ دفعٍ: الصرفُ عبرَ اللوحةِ وحدَهُ،
 *   ١٠ ريالاتٍ للمستخدمِ المؤهَّلِ (سائقٌ أو عميلٌ)، ٦ أشهرٍ للسائقِ الشريكِ
 *   و٤ للمستقلِّ قبلَ الصرفِ النقديِّ، والسائقُ يستبدلُ برصيدِ اشتراكٍ.
 * `WR-48` (٢٠٢٦-١١-١١): قسمُ «استقطابُ المسوّقين» داخلَ الصفحةِ نفسِها — لا صفحةٌ ثانية:
 *   من استقطبَ مَن، وتقدّمُ العشرةِ، ومكافأةُ ١٠٠ ريالٍ في الدفترِ نفسِه (نوعُ
 *   `marketer_recruitment`)، وتعليقُ المسوّقِ المشتبهِ بهِ، وتصحيحُ العلاقةِ، وسجلٌّ إداريٌّ.
 */

import { formatDateTime, shortId } from "../format.ts";
import { type BadgeTone, badge, escapeHtml, metricCard, section, table } from "../layout.ts";
import type { CityOption } from "./drivers.ts";

// ---------------------------------------------------------------------------
// البياناتُ — صورةُ الصفحةِ كما يقرؤها المسارُ
// ---------------------------------------------------------------------------

export interface ReferralMarketerCardRow {
  readonly id: string;
  readonly code: string | null;
  readonly kind: "driver" | "independent";
  readonly fullName: string;
  readonly telegramId: string;
  readonly cityName: string;
  readonly status: string;
  readonly registrations: number;
  readonly qualified: number;
  readonly pendingAmount: number;
  readonly approvedAmount: number;
  readonly paidAmount: number;
  readonly createdAt: Date;
}

export interface ReferralLedgerCardRow {
  readonly id: string;
  readonly marketerName: string;
  readonly code: string | null;
  readonly kind: string;
  readonly reason: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: string;
  readonly eligibleAt: Date;
  readonly decidedBy: string | null;
  readonly createdAt: Date;
}

export interface ReferralAttributionCardRow {
  readonly id: string;
  readonly marketerName: string;
  readonly code: string;
  readonly userName: string;
  readonly kind: string;
  readonly source: string;
  readonly status: string;
  readonly completedOrders: number;
  readonly requiredOrders: number;
  readonly qualified: boolean;
  readonly attributedAt: Date;
}

export interface RecruitmentCardRow {
  readonly id: string;
  readonly recruiterId: string;
  readonly recruiterName: string;
  readonly recruiterCode: string | null;
  readonly recruitId: string;
  readonly recruitName: string;
  readonly recruitCode: string | null;
  readonly recruitStatus: string;
  readonly status: string;
  readonly source: string;
  readonly flags: readonly string[];
  readonly qualifiedDrivers: number;
  readonly qualifiedCustomers: number;
  readonly qualifiedTotal: number;
  readonly required: number;
  readonly thresholdReachedAt: Date | null;
  readonly ledgerId: string | null;
  readonly rewardStatus: string | null;
  readonly rewardAmount: number | null;
  readonly rewardReason: string | null;
  readonly attributedAt: Date;
}

export interface RecruitmentStatsCard {
  readonly total: number;
  readonly active: number;
  readonly zero: number;
  readonly inProgress: number;
  readonly completed: number;
  readonly rewardsTotal: number;
  readonly rewardsPending: number;
  readonly rewardsApproved: number;
  readonly rewardsPaid: number;
}

export interface ReferralAuditCardRow {
  readonly id: string;
  readonly actor: string;
  readonly action: string;
  readonly entity: string;
  readonly entityId: string | null;
  readonly reason: string | null;
  readonly createdAt: Date;
}

export interface RecruitmentFilterValues {
  readonly recruiter: string | null;
  readonly recruit: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly status: string | null;
}

export interface ReferralsPageData {
  readonly cityOptions: readonly CityOption[];
  readonly cityId: string;
  readonly cityName: string;
  readonly marketers: readonly ReferralMarketerCardRow[];
  readonly ledger: readonly ReferralLedgerCardRow[];
  readonly attributions: readonly ReferralAttributionCardRow[];
  /** `WR-48` — اختياريّةٌ كي لا تنكسرَ صورةُ الصفحةِ القديمةُ في الاختبارات. */
  readonly recruitments?: readonly RecruitmentCardRow[];
  readonly recruitStats?: RecruitmentStatsCard;
  readonly recruitAudit?: readonly ReferralAuditCardRow[];
  readonly recruitFilters?: RecruitmentFilterValues;
  readonly csrfToken: string;
}

// ---------------------------------------------------------------------------
// التسمياتُ والألوانُ
// ---------------------------------------------------------------------------

const KIND_LABEL: Readonly<Record<string, string>> = {
  driver: "سائق شريك",
  independent: "مسوّق مستقل",
  driver_qualification: "سائق مؤهَّل",
  customer_qualification: "عميل مؤهَّل",
  first_subscription: "اشتراك أول",
  renewal: "تجديد",
  // `WR-48`: مكافأةُ صاحبِ الدعوةِ — نوعٌ مستقلٌّ في الدفترِ نفسِه لا يختلطُ بالمباشرة.
  marketer_recruitment: "استقطاب مسوّق (١٠٠)",
};

const STATUS_LABEL: Readonly<Record<string, string>> = {
  pending: "قيد الانتظار",
  under_review: "تحت المراجعة",
  approved: "معتمد",
  payable: "قابل للصرف",
  paid: "مصروف",
  reversed: "معكوس",
  rejected: "مرفوض",
};

const STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  pending: "muted",
  under_review: "warn",
  approved: "ok",
  payable: "ok",
  paid: "ok",
  reversed: "bad",
  rejected: "bad",
};

const ATTR_STATUS_LABEL: Readonly<Record<string, string>> = {
  active: "فعّال",
  reassigned: "مُصحَّح",
  removed: "مفكوك",
};

const ATTR_STATUS_TONE: Readonly<Record<string, BadgeTone>> = {
  active: "ok",
  reassigned: "warn",
  removed: "bad",
};

const SOURCE_LABEL: Readonly<Record<string, string>> = {
  landing: "صفحة الهبوط",
  bot_driver: "بوت السائقين",
  bot_rider: "بوت الراكب",
  miniapp_direct: "الميني آب",
  bot_partners: "بوت الشركاء",
};

const FLAG_LABEL: Readonly<Record<string, string>> = {
  SAME_PHONE: "هاتفٌ مطابقٌ لصاحبِ الدعوة",
  SAME_EMAIL: "بريدٌ مطابقٌ لصاحبِ الدعوة",
  SAME_PHONE_AS_RECRUITER: "هاتفٌ مطابقٌ لصاحبِ الدعوة",
  SAME_EMAIL_AS_RECRUITER: "بريدٌ مطابقٌ لصاحبِ الدعوة",
  RECRUITER_NOT_ACTIVE: "صاحبُ الدعوةِ غيرُ نشط",
  RECRUIT_NOT_ACTIVE: "المسوّقُ المستقطَبُ غيرُ نشط",
  RECRUITER_AMONG_QUALIFIED: "صاحبُ الدعوةِ بينَ المؤهَّلين",
  SELF_SERVED_ORDERS: "طلباتٌ دائريّةٌ بينَ الطرفَين",
};

const AUDIT_LABEL: Readonly<Record<string, string>> = {
  reassign_recruitment: "نقلُ علاقةِ استقطاب",
  remove_recruitment: "فكُّ علاقةِ استقطاب",
  recruitment_bonus_held: "تعليقُ مكافأةٍ للمراجعة",
  recruitment_bonus_reversed: "عكسُ مكافأةِ استقطاب",
  recruitment_bonus_paid_below_threshold: "مكافأةٌ مصروفةٌ هبطَ عدُّها",
  suspend_marketer: "تعليقُ مسوّق",
  reinstate_marketer: "إعادةُ مسوّق",
};

const RECRUIT_FILTER_LABEL: Readonly<Record<string, string>> = {
  zero: "بلا مؤهَّلين",
  in_progress: "قيد العشرة (١–٩)",
  completed: "أكملوا العشرة",
  suspended: "مسوّقٌ معلَّق",
  reassigned: "علاقةٌ مُصحَّحة",
  removed: "علاقةٌ مفكوكة",
  pending: "مكافأة: قيد الانتظار",
  under_review: "مكافأة: تحت المراجعة",
  approved: "مكافأة: معتمدة",
  payable: "مكافأة: قابلة للصرف",
  paid: "مكافأة: مصروفة",
  reversed: "مكافأة: معكوسة",
  rejected: "مكافأة: مرفوضة",
};

function statusBadge(status: string): string {
  return badge(STATUS_LABEL[status] ?? status, STATUS_TONE[status] ?? "muted");
}

function sar(amount: number): string {
  return `${amount.toLocaleString("ar-SA", { maximumFractionDigits: 2 })} ر.س`;
}

// ---------------------------------------------------------------------------
// الصفحةُ
// ---------------------------------------------------------------------------

export function renderReferralsPage(data: ReferralsPageData): string {
  const cityPicker =
    data.cityOptions.length > 0
      ? `<div class="city-picker">
        <label for="ref-city">المدينة:</label>
        <select id="ref-city" data-nav-param="city" aria-label="اختر المدينة">
          ${data.cityOptions
            .map(
              (city) =>
                `<option value="${escapeHtml(city.id)}"${city.id === data.cityId ? " selected" : ""}>${escapeHtml(city.nameAr)}</option>`,
            )
            .join("")}
        </select>
      </div>`
      : "";

  // ------------------------------------------------------------------ المسوّقون
  const totalPending = data.marketers.reduce((sum, m) => sum + m.pendingAmount, 0);
  const totalApproved = data.marketers.reduce((sum, m) => sum + m.approvedAmount, 0);
  const totalPaid = data.marketers.reduce((sum, m) => sum + m.paidAmount, 0);
  const totalQualified = data.marketers.reduce((sum, m) => sum + m.qualified, 0);

  const marketerRows = data.marketers.map((m) => [
    `<bdi class="mono">${escapeHtml(m.code ?? "—")}</bdi>`,
    `<div>${escapeHtml(m.fullName)}</div>
     <div class="card-hint mono">${escapeHtml(m.telegramId)}</div>`,
    KIND_LABEL[m.kind] ?? m.kind,
    badge(
      m.status === "active" ? "نشط" : m.status === "suspended" ? "معلَّق للمراجعة" : m.status,
      m.status === "active" ? "ok" : "warn",
    ),
    escapeHtml(m.cityName),
    `${escapeHtml(String(m.registrations))} <span class="card-hint">(${escapeHtml(String(m.qualified))} مؤهَّل)</span>`,
    `${escapeHtml(sar(m.pendingAmount))} <span class="card-hint">/${escapeHtml(sar(m.approvedAmount))} / ${escapeHtml(sar(m.paidAmount))}</span>`,
    formatDateTime(m.createdAt),
    // الأفعالُ: صرفٌ نقديٌّ واستبدالُ رصيدٍ — للسائقِ الشريكِ الاستبدالُ وحدَهُ.
    `<form class="inline" method="post" data-confirm="صرفٌ نقديٌّ لكلِّ بنودِ ${escapeHtml(m.fullName)} المعتمدةِ المستحقّةِ؟ التحويلُ يدويٌّ ويُوثَّقُ بسجلِّ التدقيقِ." action="/admin/referrals/marketers/${escapeHtml(m.id)}/pay">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken)}">
  <input type="text" name="notes" placeholder="مرجع التحويل (اختياري)" maxlength="200" aria-label="مرجع التحويل">
  <button class="ghost" type="submit">صرف نقدي</button>
</form>${
      m.kind === "driver"
        ? `<form class="inline" method="post" data-confirm="استبدالُ كلِّ مكافآتِ ${escapeHtml(m.fullName)} المعتمدةِ برصيدِ اشتراكٍ؟" action="/admin/referrals/marketers/${escapeHtml(m.id)}/convert">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken)}">
  <button class="ghost" type="submit">استبدال برصيد اشتراك</button>
</form>`
        : ""
    }${marketerStatusForm(m.id, m.fullName, m.status, data.csrfToken)}`,
  ]);

  // ------------------------------------------------------------------ الدفترُ
  const ledgerRows = data.ledger.map((l) => [
    `<span class="mono">${escapeHtml(shortId(l.id))}</span>`,
    `<div>${escapeHtml(l.marketerName)}</div>
     <div class="card-hint mono">${escapeHtml(l.code ?? "")}</div>`,
    KIND_LABEL[l.kind] ?? l.kind,
    escapeHtml(l.reason),
    `<b>${escapeHtml(sar(l.amount))}</b>`,
    statusBadge(l.status),
    `<div class="card-hint">${escapeHtml(formatDateTime(l.eligibleAt))}</div>`,
    l.decidedBy === null ? "—" : `<div class="card-hint">${escapeHtml(l.decidedBy)}</div>`,
    formatDateTime(l.createdAt),
    // قرارٌ على بندٍ قائمٍ: الاعتمادُ والرفضُ والمراجعةُ — البندُ المنتهيُّ لا يُفتَحُ.
    ["pending", "under_review", "approved", "payable"].includes(l.status)
      ? `<form class="inline" method="post" action="/admin/referrals/ledger/${escapeHtml(l.id)}/decide">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken)}">
  <input type="text" name="reason" placeholder="السبب (لازم للرفض)" maxlength="300" aria-label="سبب القرار">
  <button class="ghost" name="decision" value="approved" type="submit">اعتماد</button>
  <button class="ghost" name="decision" value="rejected" type="submit">رفض</button>
  <button class="ghost" name="decision" value="under_review" type="submit">مراجعة</button>
</form>`
      : "—",
  ]);

  // ------------------------------------------------------------------ الإسناداتُ
  const attributionRows = data.attributions.map((a) => [
    `<span class="mono">${escapeHtml(shortId(a.id))}</span>`,
    `<div>${escapeHtml(a.userName)}</div>`,
    a.kind === "driver" ? "كابتن" : "عميل",
    `<div>${escapeHtml(a.marketerName)}</div>
     <div class="card-hint mono">${escapeHtml(a.code)}</div>`,
    SOURCE_LABEL[a.source] ?? a.source,
    `${badge(
      ATTR_STATUS_LABEL[a.status] ?? a.status,
      ATTR_STATUS_TONE[a.status] ?? "muted",
    )}${a.status === "active" && a.qualified ? badge("مؤهَّل", "ok") : ""}`,
    `${escapeHtml(String(a.completedOrders))} / ${escapeHtml(String(a.requiredOrders))}`,
    formatDateTime(a.attributedAt),
  ]);

  const recruitmentBlock = renderRecruitmentSection(data);

  return `<h1>الإحالات والتسويق — ${escapeHtml(data.cityName)}</h1>
<div class="city-picker-bar">${cityPicker}</div>
<div class="cards cards--spaced">
  ${metricCard("مسوّقون", String(data.marketers.length))}
  ${metricCard("مستخدمون مؤهَّلون", String(totalQualified))}
  ${metricCard("قيد الانتظار", sar(totalPending))}
  ${metricCard("معتمدٌ غيرُ مصروفٍ", sar(totalApproved))}
  ${metricCard("مصروفٌ", sar(totalPaid))}
</div>
${section(
  "المسوّقون",
  table({
    headers: [
      "الرمز",
      "المسوّق",
      "النوع",
      "الحالة",
      "المدينة",
      "التسجيلات",
      "الدفتر (انتظار/معتمد/مصروف)",
      "منذ",
      "",
    ],
    rows: marketerRows,
    emptyText: "لا مسوّقين في هذه المدينة بعد",
    caption: "المسوّقون",
  }),
  "السائقُ الشريكُ يُزوَّدُ برابطِهِ فورَ تسجيلِهِ، والمستقلُّ يسجّلُ من لوحةِ الشركاءِ. الصرفُ النقديُّ بعدَ ٦ أشهرٍ للسائقِ الشريكِ و٤ للمستقلِّ، والاستبدالُ برصيدِ الاشتراكِ للسائقِ الشريكِ وحدَهُ.",
)}
${section(
  "دفتر العمولات",
  table({
    headers: [
      "البند",
      "المسوّق",
      "النوع",
      "السبب",
      "المبلغ",
      "الحالة",
      "أهلية الصرف",
      "القارر",
      "أُنشئ",
      "",
    ],
    rows: ledgerRows,
    emptyText: "لا بنود في الدفتر بعد",
    caption: "دفتر العمولات",
  }),
  "كلُّ تغييرٍ في الرصيدِ بندٌ في هذا الدفترِ — لا استثناء. الاعتمادُ يجعلُ البندَ صالحاً للصرفِ أو الاستبدالِ، والرفضُ يُعلَّلُ وجوباً، والبندُ المصروفُ أو المعكوسُ نهائيٌّ لا يُعادُ فتحُهُ.",
)}
${section(
  "الإسنادات",
  table({
    headers: ["الإسناد", "المستخدم", "النوع", "المسوّق", "القناة", "الحالة", "الطلبات", "أُسند"],
    rows: attributionRows,
    emptyText: "لا إسنادات في هذه المدينة بعد",
    caption: "الإسنادات",
  }),
  "الإسنادُ أولُ لمسةٍ (First-Touch) لا يُنقلُ بفتحِ رابطٍ آخرَ، وتصحيحُهُ الإداريُّ أدناه يعكسُ استحقاقاتِ الإسنادِ القديمِ ويُوثَّقُ في سجلِّ التدقيقِ.",
)}
<form class="filters" method="post" action="/admin/referrals/attribution/reassign">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken)}">
  <label>تصحيح إسنادٍ
    <input type="text" name="user_id" required placeholder="معرّف المستخدم (uuid)" aria-label="معرّف المستخدم">
  </label>
  <label>إلى المسوّق
    <input type="text" name="marketer_id" required placeholder="معرّف المسوّق (uuid)" aria-label="معرّف المسوّق الجديد">
  </label>
  <label>السبب
    <input type="text" name="reason" required placeholder="سبب التصحيح (٣ أحرفٍ على الأقل)" maxlength="300" aria-label="سبب التصحيح">
  </label>
  <button type="submit" data-confirm="نقلُ الإسنادِ يعكسُ استحقاقاتِ المسوّقِ القديمِ غيرَ المنتهيةِ ويُنشئُ إسناداً جديداً. أُصحّحُ؟">تصحيح</button>
</form>
${recruitmentBlock}`;
}

/** تعليقُ مسوّقٍ مشتبهٍ بهِ أو إعادتُه — السببُ لازمٌ، والتعليقُ يعلّقُ مكافآتِه غيرَ المصروفة. */
function marketerStatusForm(id: string, name: string, status: string, csrf: string): string {
  const suspend = status === "active";
  return `<form class="inline" method="post" data-confirm="${escapeHtml(
    suspend
      ? `تعليقُ ${name}؟ تنتقلُ مكافآتُه غيرُ المصروفةِ (ومكافآتُ استقطابِه) إلى المراجعةِ ولا تُدفع.`
      : `إعادةُ ${name} إلى النشاط؟ البنودُ المعلَّقةُ تبقى للمراجعةِ اليدويّة.`,
  )}" action="/admin/referrals/marketers/${escapeHtml(id)}/status">
  <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
  <input type="hidden" name="status" value="${suspend ? "suspended" : "active"}">
  <input type="text" name="reason" required placeholder="السبب" maxlength="300" aria-label="سبب تغيير الحالة">
  <button class="ghost" type="submit">${suspend ? "تعليق للمراجعة" : "إعادة تفعيل"}</button>
</form>`;
}

// ---------------------------------------------------------------------------
// `WR-48` — استقطابُ المسوّقين
// ---------------------------------------------------------------------------

function renderRecruitmentSection(data: ReferralsPageData): string {
  const stats = data.recruitStats;
  const rows = data.recruitments ?? [];
  const audit = data.recruitAudit ?? [];
  const f = data.recruitFilters ?? {
    recruiter: null,
    recruit: null,
    from: null,
    to: null,
    status: null,
  };
  const value = (v: string | null) => escapeHtml(v ?? "");

  const statsCards =
    stats === undefined
      ? ""
      : `<div class="cards cards--spaced">
  ${metricCard("إجمالي المسوّقين المستقطَبين", String(stats.total))}
  ${metricCard("النشطون", String(stats.active), "لديهم مؤهَّلٌ واحدٌ على الأقل")}
  ${metricCard("بلا مؤهَّلين", String(stats.zero))}
  ${metricCard("من ١ إلى ٩", String(stats.inProgress))}
  ${metricCard("أكملوا العشرة", String(stats.completed))}
  ${metricCard("إجمالي مكافآت الاستقطاب", sar(stats.rewardsTotal))}
  ${metricCard("معلَّقة", sar(stats.rewardsPending), "قيد الانتظار أو المراجعة")}
  ${metricCard("معتمدة غير مصروفة", sar(stats.rewardsApproved))}
  ${metricCard("مدفوعة", sar(stats.rewardsPaid))}
</div>`;

  const filterForm = `<form class="filters" method="get" action="/admin/referrals">
  <input type="hidden" name="city" value="${escapeHtml(data.cityId)}">
  <label>صاحب الدعوة <input type="text" name="rc_recruiter" value="${value(f.recruiter)}" maxlength="60" placeholder="الاسم أو الرمز" aria-label="صاحب الدعوة"></label>
  <label>المستقطَب <input type="text" name="rc_recruit" value="${value(f.recruit)}" maxlength="60" placeholder="الاسم أو الرمز" aria-label="المسوّق المستقطَب"></label>
  <label>من <input type="date" name="rc_from" value="${value(f.from)}" aria-label="من تاريخ"></label>
  <label>إلى <input type="date" name="rc_to" value="${value(f.to)}" aria-label="إلى تاريخ"></label>
  <label>الحالة <select name="rc_status" aria-label="الحالة">
    <option value="">الكل</option>
    ${Object.entries(RECRUIT_FILTER_LABEL)
      .map(
        ([key, label]) =>
          `<option value="${escapeHtml(key)}"${f.status === key ? " selected" : ""}>${escapeHtml(label)}</option>`,
      )
      .join("")}
  </select></label>
  <button type="submit">تصفية</button>
</form>`;

  const tableRows = rows.map((r) => {
    const reached = r.qualifiedTotal >= r.required;
    const flags = r.flags.map((flag) => badge(FLAG_LABEL[flag] ?? flag, "warn")).join(" ");
    return [
      `<span class="mono">${escapeHtml(shortId(r.id))}</span>`,
      `<div>${escapeHtml(r.recruiterName)}</div>
     <div class="card-hint mono">${escapeHtml(r.recruiterCode ?? "—")}</div>`,
      `<div>${escapeHtml(r.recruitName)}</div>
     <div class="card-hint mono">${escapeHtml(r.recruitCode ?? "—")}</div>${
       r.recruitStatus === "active" ? "" : badge("معلَّق", "bad")
     }`,
      `${badge(ATTR_STATUS_LABEL[r.status] ?? r.status, ATTR_STATUS_TONE[r.status] ?? "muted")} ${flags}`,
      `${escapeHtml(String(r.qualifiedDrivers))} <span class="card-hint">سائق</span> + ${escapeHtml(
        String(r.qualifiedCustomers),
      )} <span class="card-hint">عميل</span>`,
      `<b>${escapeHtml(String(Math.min(r.qualifiedTotal, r.required)))} / ${escapeHtml(String(r.required))}</b>${
        reached ? ` ${badge("مستحق", "ok")}` : ""
      }`,
      r.thresholdReachedAt === null ? "—" : formatDateTime(r.thresholdReachedAt),
      r.rewardStatus === null
        ? "—"
        : `${statusBadge(r.rewardStatus)} <span class="card-hint">${escapeHtml(
            sar(r.rewardAmount ?? 0),
          )}</span>${r.ledgerId === null ? "" : `<div class="card-hint mono">${escapeHtml(shortId(r.ledgerId))}</div>`}`,
      SOURCE_LABEL[r.source] ?? r.source,
      formatDateTime(r.attributedAt),
    ];
  });

  const auditRows = audit.map((a) => [
    formatDateTime(a.createdAt),
    escapeHtml(AUDIT_LABEL[a.action] ?? a.action),
    `<span class="mono">${escapeHtml(a.entity)}${a.entityId === null ? "" : `:${escapeHtml(shortId(a.entityId))}`}</span>`,
    escapeHtml(a.reason ?? "—"),
    `<span class="mono">${escapeHtml(a.actor)}</span>`,
  ]);

  return `${section(
    "استقطاب المسوّقين",
    `${statsCards}${filterForm}${table({
      headers: [
        "العلاقة",
        "صاحب الدعوة",
        "المسوّق المستقطَب",
        "الحالة",
        "المؤهَّلون",
        "التقدّم",
        "بلوغ العشرة",
        "مكافأة ١٠٠",
        "القناة",
        "أُسند",
      ],
      rows: tableRows,
      emptyText: "لا علاقات استقطاب مطابقة",
      caption: "استقطاب المسوّقين",
    })}`,
    "مكافأةُ صاحبِ الدعوةِ ١٠٠ ريالٍ مرّةً واحدةً لكلِّ مسوّقٍ مستقطَبٍ يبلغُ ١٠ مستخدمينَ مؤهَّلينَ مختلفين (بشروطِ ٥ طلباتٍ للسائقِ و٣ للعميل)، وتُقيَّدُ في دفترِ العمولاتِ أعلاهُ بنوعِ «استقطاب مسوّق» فتُعتمدُ وتُصرفُ بالأفعالِ نفسِها ومواعيدِها. المسوّقُ المستقطَبُ يحتفظُ بمكافآتِه المباشرةِ ١٠ ريالاتٍ كما هيَ. عندَ الاشتباهِ تُعلَّقُ المكافأةُ للمراجعةِ ولا تُدفعُ تلقائيّاً.",
  )}
<form class="filters" method="post" action="/admin/referrals/recruitment/reassign">
  <input type="hidden" name="csrf" value="${escapeHtml(data.csrfToken)}">
  <label>تصحيح علاقة استقطاب
    <input type="text" name="recruit_id" required placeholder="معرّف المسوّق المستقطَب (uuid)" aria-label="معرّف المسوّق المستقطَب">
  </label>
  <label>إلى صاحب دعوة
    <input type="text" name="recruiter_id" placeholder="معرّف صاحب الدعوة الجديد — فارغٌ = فكُّ العلاقة" aria-label="معرّف صاحب الدعوة الجديد">
  </label>
  <label>السبب
    <input type="text" name="reason" required placeholder="سبب التصحيح (٣ أحرفٍ على الأقل)" maxlength="300" aria-label="سبب تصحيح العلاقة">
  </label>
  <button type="submit" data-confirm="تصحيحُ العلاقةِ يوسمُ القديمةَ ولا يحذفُها، ويعكسُ مكافأتَها غيرَ المصروفةِ، ويُسجَّلُ في السجلِّ الإداريّ. أُصحّحُ؟">تصحيح</button>
</form>
${section(
  "السجل الإداري للاستقطاب",
  table({
    headers: ["الوقت", "الإجراء", "الكيان", "السبب", "المنفِّذ"],
    rows: auditRows,
    emptyText: "لا إجراءات مسجَّلة بعد",
    caption: "السجل الإداري للاستقطاب",
  }),
  "كلُّ تعديلٍ على علاقةِ استقطابٍ أو مكافأتِها أو حالةِ مسوّقٍ يُسجَّلُ هنا بالسببِ والمنفِّذِ والوقت، ولا يُحذفُ تاريخٌ.",
)}`;
}
