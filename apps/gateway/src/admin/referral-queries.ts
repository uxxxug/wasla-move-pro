/**
 * الغرض: قراءاتُ وأفعالُ لوحةِ الإدارةِ لمنظومةِ الإحالاتِ — المسوّقونَ ودفترُ
 *   العمولاتِ والإسناداتُ، وقراراتُ الدفترِ (مراجعةٌ/اعتمادٌ/رفضٌ) والصرفُ
 *   النقديُّ واستبدالُ رصيدِ الاشتراكِ وتصحيحُ الإسنادِ. كلُّ فعلٍ كتابيٍّ
 *   **دالّةُ قاعدةٍ ذرّيّةٌ موثَّقةٌ في سجلِّ التدقيقِ** — لا منطقَ قرارٍ هنا.
 * الحالة: منفّذ فعلياً — منظومةُ الإحالاتِ (٢٠٢٦-١١-١٠).
 * ينتمي إلى: apps/gateway/src/admin
 * يُستخدم من: `apps/gateway/src/routes/admin-ui.ts`
 * الحاكم: docs/adr/0007-layering.md · قرارُ المالكِ ٢٠٢٦-١١-١٠ (لا نظامَ دفعٍ:
 *   الصرفُ عبرَ اللوحةِ وحدَهُ، ١٠ ريالاتٍ للمستخدمِ المؤهَّلِ، ٦ أشهرٍ للسائقِ
 *   الشريكِ و٤ للمستقلِّ، واستبدالُ السائقِ برصيدِ اشتراكٍ).
 */

import type { Sql } from "../../../../packages/infrastructure/db/client.ts";

/** نتيجةُ فعلٍ كتابيٍّ — `ok:false` مع سببٍ منَ القاعدةِ لا نصٍّ مُختلَقٍ. */
export interface ReferralWriteOutcome {
  readonly ok: boolean;
  readonly error: string | null;
  readonly changed: boolean;
  /** تفاصيلُ ناجحةٍ إن وُجدت (المبلغُ وعددُ البنودِ في الصرفِ والاستبدالِ). */
  readonly amount: number | null;
  readonly entries: number | null;
}

function readWrite(value: unknown): ReferralWriteOutcome {
  if (typeof value !== "object" || value === null) {
    return { ok: false, error: "UNREADABLE_RESPONSE", changed: false, amount: null, entries: null };
  }
  const record = value as Record<string, unknown>;
  return {
    ok: record.ok === true,
    error: record.ok === true ? null : String(record.error ?? "UNKNOWN"),
    changed: record.ok === true && record.paid !== false && record.converted !== false,
    amount: record.ok === true && typeof record.amount === "number" ? record.amount : null,
    entries: record.ok === true && typeof record.entries === "number" ? record.entries : null,
  };
}

// ---------------------------------------------------------------------------
// القراءات
// ---------------------------------------------------------------------------

export interface ReferralMarketerRow {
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

export async function listReferralMarketers(
  sql: Sql,
  cityId: string,
): Promise<readonly ReferralMarketerRow[]> {
  const rows = await sql<
    {
      id: string;
      code: string | null;
      kind: string;
      full_name: string;
      telegram_id: string;
      city_name: string;
      status: string;
      registrations: number;
      qualified: number;
      pending_amount: number;
      approved_amount: number;
      paid_amount: number;
      created_at: Date;
    }[]
  >`
    select m.id,
           (select c.code from referral_codes c
             where c.marketer_id = m.id and c.status = 'active'
             order by c.created_at limit 1) as code,
           m.kind::text as kind,
           m.full_name, m.telegram_id::text as telegram_id,
           ci.name_ar as city_name, m.status,
           (select count(*) from referral_attributions a
             where a.marketer_id = m.id and a.status = 'active')::int as registrations,
           (select count(*) from referral_attributions a
             join referral_progress p on p.attribution_id = a.id
             where a.marketer_id = m.id and a.status = 'active'
               and p.qualified_at is not null)::int as qualified,
           (select coalesce(sum(l.amount), 0) from commission_ledger l
             where l.marketer_id = m.id and l.status = 'pending') as pending_amount,
           (select coalesce(sum(l.amount), 0) from commission_ledger l
             where l.marketer_id = m.id and l.status in ('approved', 'payable')
               and l.payout_id is null) as approved_amount,
           (select coalesce(sum(l.amount), 0) from commission_ledger l
             where l.marketer_id = m.id and l.status = 'paid') as paid_amount,
           m.created_at
      from referral_marketers m
      join cities ci on ci.id = m.city_id
     where m.city_id = ${cityId}::uuid
     order by m.created_at desc
     limit 100
  `;
  return rows.map((r) => ({
    id: String(r.id),
    code: r.code === null ? null : String(r.code),
    kind: r.kind === "driver" ? "driver" : "independent",
    fullName: String(r.full_name),
    telegramId: String(r.telegram_id),
    cityName: String(r.city_name),
    status: String(r.status),
    registrations: Number(r.registrations),
    qualified: Number(r.qualified),
    pendingAmount: Number(r.pending_amount),
    approvedAmount: Number(r.approved_amount),
    paidAmount: Number(r.paid_amount),
    createdAt: r.created_at instanceof Date ? r.created_at : new Date(String(r.created_at)),
  }));
}

export interface ReferralLedgerRow {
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

export async function listCommissionLedger(
  sql: Sql,
  cityId: string,
): Promise<readonly ReferralLedgerRow[]> {
  const rows = await sql<
    {
      id: string;
      marketer_name: string;
      code: string | null;
      kind: string;
      reason: string;
      amount: number;
      currency: string;
      status: string;
      eligible_at: Date;
      decided_by: string | null;
      created_at: Date;
    }[]
  >`
    select l.id, m.full_name as marketer_name,
           (select c.code from referral_codes c
             where c.marketer_id = m.id and c.status = 'active'
             order by c.created_at limit 1) as code,
           l.kind::text as kind, l.reason, l.amount, l.currency,
           l.status::text as status, l.eligible_at, l.decided_by, l.created_at
      from commission_ledger l
      join referral_marketers m on m.id = l.marketer_id
     where l.city_id = ${cityId}::uuid
     order by l.created_at desc
     limit 100
  `;
  return rows.map((r) => ({
    id: String(r.id),
    marketerName: String(r.marketer_name),
    code: r.code === null ? null : String(r.code),
    kind: String(r.kind),
    reason: String(r.reason ?? ""),
    amount: Number(r.amount),
    currency: String(r.currency),
    status: String(r.status),
    eligibleAt: r.eligible_at instanceof Date ? r.eligible_at : new Date(String(r.eligible_at)),
    decidedBy: r.decided_by === null ? null : String(r.decided_by),
    createdAt: r.created_at instanceof Date ? r.created_at : new Date(String(r.created_at)),
  }));
}

export interface ReferralAttributionRow {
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

export async function listReferralAttributions(
  sql: Sql,
  cityId: string,
): Promise<readonly ReferralAttributionRow[]> {
  const rows = await sql<
    {
      id: string;
      marketer_name: string;
      code: string;
      user_name: string;
      kind: string;
      source: string;
      status: string;
      completed_orders: number;
      required_orders: number;
      qualified: boolean;
      attributed_at: Date;
    }[]
  >`
    select a.id, m.full_name as marketer_name, a.code,
           case when a.kind = 'driver' then 'كابتن'
                else split_part(coalesce(u.full_name, 'عميل'), ' ', 1) end as user_name,
           a.kind, a.source::text as source, a.status::text as status,
           p.completed_orders::int as completed_orders,
           p.required_orders::int as required_orders,
           (p.qualified_at is not null) as qualified,
           a.attributed_at
      from referral_attributions a
      join referral_marketers m on m.id = a.marketer_id
      join users u on u.id = a.user_id
      left join referral_progress p on p.attribution_id = a.id
     where a.city_id = ${cityId}::uuid
     order by a.attributed_at desc
     limit 100
  `;
  return rows.map((r) => ({
    id: String(r.id),
    marketerName: String(r.marketer_name),
    code: String(r.code),
    userName: String(r.user_name),
    kind: String(r.kind),
    source: String(r.source),
    status: String(r.status),
    completedOrders: Number(r.completed_orders ?? 0),
    requiredOrders: Number(r.required_orders ?? 0),
    qualified: r.qualified === true,
    attributedAt:
      r.attributed_at instanceof Date ? r.attributed_at : new Date(String(r.attributed_at)),
  }));
}

// ---------------------------------------------------------------------------
// الأفعال الكتابية — دوالُّ قاعدةٍ ذرّيّةٌ لا منطقَ قرارٍ في TypeScript
// ---------------------------------------------------------------------------

/** قرارٌ على بندِ دفترٍ: `under_review` أو `approved` أو `rejected` (برفضِ سببٍ). */
export async function adminDecideCommission(
  sql: Sql,
  ledgerId: string,
  decision: string,
  actor: string,
  reason: string | null,
): Promise<ReferralWriteOutcome> {
  const rows = await sql<{ result: unknown }[]>`
    select referral_decide_commission(
      ${ledgerId}::uuid, ${decision}::text, ${actor}::text, ${reason}::text
    ) as result
  `;
  return readWrite(rows[0]?.result);
}

/** صرفٌ نقديٌّ لكلِّ بنودِ المسوّقِ المعتمدةِ المستحقّةِ — قرارُ المالكِ: لا نظامَ دفعٍ، فالتحويلُ يدويٌّ موثَّقٌ. */
export async function adminPayCommissions(
  sql: Sql,
  marketerId: string,
  method: string,
  notes: string,
  actor: string,
): Promise<ReferralWriteOutcome> {
  // البنودُ المستحقةُ تُجمعُ أولاً (لا يصرفُ الدفعُ بنداً قبلَ أجَلِهِ)، ثم
  // تُمرَّر مصفوفةً إلى الدالّةِ الذرّيّةِ — فارغةً تعني «لا شيءَ قابلٌ للصرفِ».
  const payable = await sql<{ id: string }[]>`
    select l.id from commission_ledger l
     where l.marketer_id = ${marketerId}::uuid
       and l.status in ('approved', 'payable')
       and l.payout_id is null
       and l.eligible_at <= now()
     order by l.created_at
  `;
  const ids = payable.map((r) => String(r.id));
  if (ids.length === 0) {
    return { ok: true, error: null, changed: false, amount: 0, entries: 0 };
  }
  const rows = await sql<{ result: unknown }[]>`
    select referral_pay_commissions(
      ${marketerId}::uuid, ${ids}::uuid[], ${method}::text, ${notes}::text, ${actor}::text
    ) as result
  `;
  return readWrite(rows[0]?.result);
}

/** استبدالُ مكافآتِ السائقِ الشريكِ برصيدِ اشتراكٍ — مسارُ السائقِ وحدَهُ. */
export async function adminConvertToCredit(
  sql: Sql,
  marketerId: string,
  actor: string,
): Promise<ReferralWriteOutcome> {
  const rows = await sql<{ result: unknown }[]>`
    select referral_convert_commission_to_credit(
      ${marketerId}::uuid, ${actor}::text
    ) as result
  `;
  return readWrite(rows[0]?.result);
}

/** تصحيحُ إسنادٍ: نقلُ مستخدمٍ إلى مسوّقٍ آخرَ معَ عكسِ استحقاقاتِ القديمِ وتدقيقٍ كاملٍ. */
export async function adminReassignAttribution(
  sql: Sql,
  userId: string,
  newMarketerId: string,
  reason: string,
  actor: string,
): Promise<ReferralWriteOutcome> {
  const rows = await sql<{ result: unknown }[]>`
    select referral_reassign_attribution(
      ${userId}::uuid, ${newMarketerId}::uuid, ${reason}::text, ${actor}::text
    ) as result
  `;
  return readWrite(rows[0]?.result);
}

// ---------------------------------------------------------------------------
// `WR-48` — استقطابُ المسوّقين: العلاقاتُ وتقدّمُ العشرةِ ومكافأةُ ١٠٠ ريالٍ
// ---------------------------------------------------------------------------

/** مرشِّحاتُ قائمةِ العلاقات — كلُّها اختياريّةٌ وتُمرَّرُ معاملاتٍ لا نصّاً. */
export interface RecruitmentFilters {
  /** اسمُ صاحبِ الدعوةِ أو كودُه (جزئيٌّ، بلا حساسيّةِ حالة). */
  readonly recruiter?: string | null;
  /** اسمُ المسوّقِ المستقطَبِ أو كودُه. */
  readonly recruit?: string | null;
  /** تاريخُ الإسنادِ من/إلى `YYYY-MM-DD`. */
  readonly from?: string | null;
  readonly to?: string | null;
  /**
   * الحالةُ: تقدّمٌ (`zero` · `in_progress` · `completed`) أو حالةُ علاقةٍ
   * (`reassigned` · `removed` · `suspended`) أو حالةُ مكافأةٍ (`pending` … `rejected`).
   */
  readonly status?: string | null;
}

export const RECRUITMENT_STATUS_FILTERS = [
  "zero",
  "in_progress",
  "completed",
  "suspended",
  "reassigned",
  "removed",
  "pending",
  "under_review",
  "approved",
  "payable",
  "paid",
  "reversed",
  "rejected",
] as const;

export interface RecruitmentRow {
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

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function cleanFilter(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, 60);
}

const asDate = (value: unknown): Date => (value instanceof Date ? value : new Date(String(value)));

export async function listMarketerRecruitments(
  sql: Sql,
  cityId: string,
  filters: RecruitmentFilters = {},
): Promise<readonly RecruitmentRow[]> {
  const recruiter = cleanFilter(filters.recruiter);
  const recruit = cleanFilter(filters.recruit);
  const from = cleanFilter(filters.from);
  const to = cleanFilter(filters.to);
  const status = cleanFilter(filters.status);
  const fromDate = from !== null && DATE_PATTERN.test(from) ? from : null;
  const toDate = to !== null && DATE_PATTERN.test(to) ? to : null;
  const statusFilter =
    status !== null && (RECRUITMENT_STATUS_FILTERS as readonly string[]).includes(status)
      ? status
      : null;
  const rows = await sql<
    {
      id: string;
      recruiter_id: string;
      recruiter_name: string;
      recruiter_code: string | null;
      recruit_id: string;
      recruit_name: string;
      recruit_code: string | null;
      recruit_status: string;
      status: string;
      source: string;
      flags: string[] | null;
      counts: { drivers?: number; customers?: number; total?: number } | string | null;
      required: number;
      threshold_reached_at: Date | null;
      ledger_id: string | null;
      reward_status: string | null;
      reward_amount: number | null;
      reward_reason: string | null;
      attributed_at: Date;
    }[]
  >`
    with base as (
      select r.*,
             rm.full_name as recruiter_name, rm.id as recruiter_id,
             (select c.code from referral_codes c
               where c.marketer_id = rm.id and c.status = 'active'
               order by c.created_at limit 1) as recruiter_code,
             nm.full_name as recruit_name, nm.id as recruit_id, nm.status as recruit_status,
             (select c.code from referral_codes c
               where c.marketer_id = nm.id and c.status = 'active'
               order by c.created_at limit 1) as recruit_code,
             referral_recruit_qualified_counts(nm.id) as counts,
             l.id as ledger_id, l.status::text as reward_status,
             l.amount as reward_amount, l.reason as reward_reason
        from referral_marketer_recruitments r
        join referral_marketers rm on rm.id = r.recruiter_marketer_id
        join referral_marketers nm on nm.id = r.recruit_marketer_id
        left join lateral (
          select l.* from commission_ledger l
           where l.recruitment_id = r.id and l.kind = 'marketer_recruitment'
           order by (l.status <> 'reversed') desc, l.created_at desc
           limit 1
        ) l on true
       where r.city_id = ${cityId}::uuid
         and (${recruiter}::text is null
              or rm.full_name ilike '%' || ${recruiter}::text || '%'
              or exists (select 1 from referral_codes c
                          where c.marketer_id = rm.id and c.code ilike ${recruiter}::text || '%'))
         and (${recruit}::text is null
              or nm.full_name ilike '%' || ${recruit}::text || '%'
              or exists (select 1 from referral_codes c
                          where c.marketer_id = nm.id and c.code ilike ${recruit}::text || '%'))
         and (${fromDate}::date is null or r.attributed_at >= ${fromDate}::date)
         and (${toDate}::date is null or r.attributed_at < ${toDate}::date + 1)
    )
    select id, recruiter_id, recruiter_name, recruiter_code, recruit_id, recruit_name,
           recruit_code, recruit_status, status::text as status, source::text as source,
           flags, counts, required_qualified as required, threshold_reached_at,
           ledger_id, reward_status, reward_amount, reward_reason, attributed_at
      from base
     where ${statusFilter}::text is null
        or (${statusFilter}::text = 'zero' and status = 'active' and (counts->>'total')::int = 0)
        or (${statusFilter}::text = 'in_progress' and status = 'active'
            and (counts->>'total')::int between 1 and required_qualified - 1)
        or (${statusFilter}::text = 'completed' and status = 'active'
            and (counts->>'total')::int >= required_qualified)
        or (${statusFilter}::text = 'suspended' and recruit_status <> 'active')
        or (${statusFilter}::text in ('reassigned', 'removed') and status::text = ${statusFilter}::text)
        or reward_status = ${statusFilter}::text
     order by attributed_at desc
     limit 200
  `;
  return rows.map((r) => {
    const counts =
      typeof r.counts === "string"
        ? (JSON.parse(r.counts) as Record<string, unknown>)
        : ((r.counts ?? {}) as Record<string, unknown>);
    return {
      id: String(r.id),
      recruiterId: String(r.recruiter_id),
      recruiterName: String(r.recruiter_name),
      recruiterCode: r.recruiter_code === null ? null : String(r.recruiter_code),
      recruitId: String(r.recruit_id),
      recruitName: String(r.recruit_name),
      recruitCode: r.recruit_code === null ? null : String(r.recruit_code),
      recruitStatus: String(r.recruit_status),
      status: String(r.status),
      source: String(r.source),
      flags: Array.isArray(r.flags) ? r.flags.map(String) : [],
      qualifiedDrivers: Number(counts.drivers ?? 0),
      qualifiedCustomers: Number(counts.customers ?? 0),
      qualifiedTotal: Number(counts.total ?? 0),
      required: Number(r.required),
      thresholdReachedAt: r.threshold_reached_at === null ? null : asDate(r.threshold_reached_at),
      ledgerId: r.ledger_id === null ? null : String(r.ledger_id),
      rewardStatus: r.reward_status === null ? null : String(r.reward_status),
      rewardAmount: r.reward_amount === null ? null : Number(r.reward_amount),
      rewardReason: r.reward_reason === null ? null : String(r.reward_reason),
      attributedAt: asDate(r.attributed_at),
    };
  });
}

export interface RecruitmentStats {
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

/** الإحصائيّاتُ العامّةُ للاستقطابِ في مدينةٍ — علاقاتٌ فعّالةٌ ومبالغُ الدفترِ بالنوعِ الجديدِ وحدَه. */
export async function recruitmentStats(sql: Sql, cityId: string): Promise<RecruitmentStats> {
  const rows = await sql<
    {
      total: number;
      active: number;
      zero: number;
      in_progress: number;
      completed: number;
      rewards_total: number;
      rewards_pending: number;
      rewards_approved: number;
      rewards_paid: number;
    }[]
  >`
    with rel as (
      select r.required_qualified,
             nm.status as recruit_status,
             (referral_recruit_qualified_counts(r.recruit_marketer_id)->>'total')::int as total
        from referral_marketer_recruitments r
        join referral_marketers nm on nm.id = r.recruit_marketer_id
       where r.city_id = ${cityId}::uuid and r.status = 'active'
    ), led as (
      select l.status::text as status, l.amount, l.payout_id
        from commission_ledger l
       where l.city_id = ${cityId}::uuid and l.kind = 'marketer_recruitment'
    )
    select (select count(*) from rel)::int as total,
           (select count(*) from rel where recruit_status = 'active' and total > 0)::int as active,
           (select count(*) from rel where total = 0)::int as zero,
           (select count(*) from rel where total between 1 and required_qualified - 1)::int as in_progress,
           (select count(*) from rel where total >= required_qualified)::int as completed,
           (select coalesce(sum(amount), 0) from led
             where status not in ('reversed', 'rejected')) as rewards_total,
           (select coalesce(sum(amount), 0) from led
             where status in ('pending', 'under_review')) as rewards_pending,
           (select coalesce(sum(amount), 0) from led
             where status in ('approved', 'payable') and payout_id is null) as rewards_approved,
           (select coalesce(sum(amount), 0) from led where status = 'paid') as rewards_paid
  `;
  const r = rows[0];
  return {
    total: Number(r?.total ?? 0),
    active: Number(r?.active ?? 0),
    zero: Number(r?.zero ?? 0),
    inProgress: Number(r?.in_progress ?? 0),
    completed: Number(r?.completed ?? 0),
    rewardsTotal: Number(r?.rewards_total ?? 0),
    rewardsPending: Number(r?.rewards_pending ?? 0),
    rewardsApproved: Number(r?.rewards_approved ?? 0),
    rewardsPaid: Number(r?.rewards_paid ?? 0),
  };
}

export interface ReferralAuditRow {
  readonly id: string;
  readonly actor: string;
  readonly action: string;
  readonly entity: string;
  readonly entityId: string | null;
  readonly reason: string | null;
  readonly createdAt: Date;
}

/** أفعالُ السجلِّ الإداريِّ الخاصّةُ بالاستقطابِ وحالةِ المسوّق. */
export const RECRUITMENT_AUDIT_ACTIONS = [
  "reassign_recruitment",
  "remove_recruitment",
  "recruitment_bonus_held",
  "recruitment_bonus_reversed",
  "recruitment_bonus_paid_below_threshold",
  "suspend_marketer",
  "reinstate_marketer",
] as const;

export async function listRecruitmentAudit(
  sql: Sql,
  cityId: string,
): Promise<readonly ReferralAuditRow[]> {
  const actions = [...RECRUITMENT_AUDIT_ACTIONS];
  const rows = await sql<
    {
      id: string;
      actor: string;
      action: string;
      entity: string;
      entity_id: string | null;
      reason: string | null;
      created_at: Date;
    }[]
  >`
    select id, actor, action, entity, entity_id, reason, created_at
      from referral_audit_log
     where city_id = ${cityId}::uuid and action = any(${actions}::text[])
     order by created_at desc
     limit 50
  `;
  return rows.map((r) => ({
    id: String(r.id),
    actor: String(r.actor),
    action: String(r.action),
    entity: String(r.entity),
    entityId: r.entity_id === null ? null : String(r.entity_id),
    reason: r.reason === null ? null : String(r.reason),
    createdAt: asDate(r.created_at),
  }));
}

/**
 * تصحيحُ علاقةِ استقطابٍ: نقلُ المسوّقِ المستقطَبِ إلى صاحبِ دعوةٍ آخرَ أو فكُّ العلاقةِ
 * (`newRecruiterId = null`). القديمُ يُوسَمُ ولا يُحذف، والمكافأةُ غيرُ المصروفةِ تُعكَس،
 * والسببُ والمنفِّذُ والوقتُ في سجلِّ التدقيق.
 */
export async function adminReassignRecruitment(
  sql: Sql,
  recruitMarketerId: string,
  newRecruiterId: string | null,
  reason: string,
  actor: string,
): Promise<ReferralWriteOutcome> {
  const rows = await sql<{ result: unknown }[]>`
    select referral_reassign_recruitment(
      ${recruitMarketerId}::uuid, ${newRecruiterId}::uuid, ${reason}::text, ${actor}::text
    ) as result
  `;
  return readWrite(rows[0]?.result);
}

/** تعليقُ مسوّقٍ مشتبهٍ بهِ أو إعادتُه — التعليقُ يحوّلُ مكافآتِه غيرَ المصروفةِ إلى المراجعة. */
export async function adminSetMarketerStatus(
  sql: Sql,
  marketerId: string,
  status: "active" | "suspended",
  reason: string,
  actor: string,
): Promise<ReferralWriteOutcome> {
  const rows = await sql<{ result: unknown }[]>`
    select referral_set_marketer_status(
      ${marketerId}::uuid, ${status}::text, ${reason}::text, ${actor}::text
    ) as result
  `;
  return readWrite(rows[0]?.result);
}
