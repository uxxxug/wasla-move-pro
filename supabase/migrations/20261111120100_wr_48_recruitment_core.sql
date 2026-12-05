-- migration-phase: expand
-- ============================================================================
-- الغرض: `WR-48` — علاقةُ استقطابِ المسوّقِ (صاحبُ الدعوةِ ← المسوّقُ المستقطَبُ)
--   وتوسيعُ الدفترِ القائمِ (`commission_ledger`) لمكافأةِ الاستقطاب. قرارُ المالكِ
--   2026-11-11: ١٠٠ ريالٍ مرّةً واحدةً لصاحبِ الدعوةِ متى بلغَ المسوّقُ المستقطَبُ
--   ١٠ مستخدمينَ مؤهَّلينَ مختلفينَ (سائقونَ أو عملاءُ بشروطِ `WR-45` نفسِها).
--   علاقةٌ مباشرةٌ واحدةٌ: لا مستوياتٍ ولا مكافآتٍ متسلسلة.
-- الحالة: منفَّذ فعلياً — 2026-11-11.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: دوالُّ `20261111120400`.
--
-- ## ما يُضافُ (توسيعٌ فقط — لا حذفَ ولا تعديلَ لسجلٍّ قائمٍ)
--   1) `referral_marketer_recruitments`: صفٌّ لكلِّ علاقةِ استقطابٍ، فعّالٌ واحدٌ
--      لكلِّ مسوّقٍ مستقطَبٍ (فهرسٌ فريدٌ جزئيٌّ في `20261111120300`)، والتصحيحُ
--      الإداريُّ يوسِمُ القديمَ `reassigned`/`removed` ولا يحذفُه.
--   2) `referral_visits.target` يقبلُ `marketer` (زيارةُ رابطِ استقطابِ مسوّقٍ).
--   3) `commission_ledger`: `attribution_id` يصيرُ اختياريّاً (مكافأةُ الاستقطابِ لا
--      تخصُّ إسنادَ مستخدمٍ بل علاقةَ استقطاب)، ويُضافُ مرجعُ العلاقةِ ولقطةُ العدِّ
--      لحظةَ بلوغِ النصابِ ومرجعُ القاعدة، وقيدٌ يُلزِمُ كلَّ صفٍّ بأحدِ المرجعَين.
--   4) إعدادانِ لكلِّ مدينةٍ في `platform_settings` (القاعدة 0.3).
--
-- ## التراجع (آمن)
--   الصورةُ السابقةُ لا تقرأُ الجدولَ ولا الأعمدةَ الجديدةَ؛ وصفوفُ الدفترِ القائمةُ
--   كلُّها تحملُ `attribution_id` فالقيدُ يصحُّ عليها. العودةُ بالصورةِ وحدَها.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) علاقةُ الاستقطاب
-- ----------------------------------------------------------------------------
create table if not exists referral_marketer_recruitments (
  id                    uuid primary key default gen_random_uuid(),
  city_id               uuid not null references cities(id),
  -- صاحبُ الدعوةِ (المستفيدُ الوحيدُ من مكافأةِ الاستقطاب).
  recruiter_marketer_id uuid not null references referral_marketers(id) on delete restrict,
  -- المسوّقُ المستقطَبُ (يحتفظُ بمكافآتِه المباشرةِ ١٠ ريالاتٍ كما هيَ).
  recruit_marketer_id   uuid not null references referral_marketers(id) on delete restrict,
  -- كودُ صاحبِ الدعوةِ لحظةَ الإسنادِ (لقطةٌ للتدقيق).
  code                  text not null,
  source                referral_channel not null,
  status                referral_attribution_status not null default 'active',
  -- النصابُ المطلوبُ لقطةً منَ الإعداداتِ وقتَ الإسنادِ: تعديلُ الإعدادِ لاحقاً لا
  -- يغيّرُ شرطَ علاقةٍ قائمة.
  required_qualified    integer not null check (required_qualified > 0),
  -- إشاراتُ اشتباهٍ تُكتشفُ عندَ الإسنادِ (هاتفٌ أو بريدٌ مطابقٌ لصاحبِ الدعوة) —
  -- تُعلِّقُ المكافأةَ للمراجعةِ بدلَ دفعِها تلقائيّاً.
  flags                 text[] not null default '{}',
  attributed_at         timestamptz not null default now(),
  -- أوّلُ لحظةٍ بلغَ فيها العدُّ النصاب (تاريخيٌّ لا يُمحى ولو عُكسَت المكافأة).
  threshold_reached_at  timestamptz,
  previous_recruitment_id uuid references referral_marketer_recruitments(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint referral_marketer_recruitments_not_self check (recruiter_marketer_id <> recruit_marketer_id)
);
create or replace trigger referral_marketer_recruitments_set_updated_at
  before update on referral_marketer_recruitments
  for each row execute function set_updated_at();

alter table referral_marketer_recruitments enable row level security;
revoke all on referral_marketer_recruitments from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2) زيارةُ رابطِ استقطابِ مسوّقٍ — `target = 'marketer'` (يُصادَقُ في 120200).
--    يُعادُ القيدُ مرّةً واحدةً فقط: إن كانَ يقبلُ `marketer` مسبقاً لا يُمَسّ.
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'referral_visits'::regclass
       and conname = 'referral_visits_target_check'
       and pg_get_constraintdef(oid) like '%marketer%'
  ) then
    alter table referral_visits drop constraint if exists referral_visits_target_check;
    alter table referral_visits add constraint referral_visits_target_check
      check (target is null or target in ('driver', 'customer', 'marketer')) not valid;
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 3) توسيعُ دفترِ العمولاتِ القائمِ — لا دفترَ ثانياً.
-- ----------------------------------------------------------------------------
alter table commission_ledger alter column attribution_id drop not null;
alter table commission_ledger
  add column if not exists recruitment_id uuid
    references referral_marketer_recruitments(id) on delete restrict;
alter table commission_ledger
  add column if not exists recruit_marketer_id uuid
    references referral_marketers(id) on delete restrict;
alter table commission_ledger add column if not exists recruit_qualified_drivers integer;
alter table commission_ledger add column if not exists recruit_qualified_customers integer;
alter table commission_ledger add column if not exists recruit_qualified_total integer;
alter table commission_ledger add column if not exists recruit_threshold_reached_at timestamptz;
-- مرجعُ قاعدةِ الاستحقاقِ: المفاتيحُ وقيمُها لحظةَ الإنشاءِ (للتدقيقِ لا للحساب).
alter table commission_ledger add column if not exists rule_ref text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'commission_ledger'::regclass
       and conname = 'commission_ledger_source_check'
  ) then
    alter table commission_ledger add constraint commission_ledger_source_check
      check (
        (kind = 'marketer_recruitment' and recruitment_id is not null and recruit_marketer_id is not null)
        or (kind <> 'marketer_recruitment' and attribution_id is not null)
      ) not valid;
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 4) الإعداداتُ — قرارُ المالكِ 2026-11-11 (is_provisional = false)
-- ----------------------------------------------------------------------------
insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_recruit_required_qualified', '10'::jsonb, 'number',
       'نصاب مكافأة استقطاب المسوّق: عدد المستخدمين المؤهَّلين المختلفين (سائقون وعملاء) للمسوّق المستقطَب', false
from cities on conflict (city_id, key) do nothing;

insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select id, 'referral_recruit_reward', '100'::jsonb, 'number',
       'مكافأة استقطاب المسوّق بالريال لصاحب الدعوة مرة واحدة عند بلوغ النصاب (0 = معطّلة)', false
from cities on conflict (city_id, key) do nothing;
