-- migration-phase: expand
-- ============================================================================
-- الغرض: منظومةُ الإحالاتِ والتسويقِ المركزيّة — الجداولُ الأساسيّة.
--   تكليفُ المالكِ (2026-11-10): كلُّ سائقٍ ومسوّقٍ قادرٌ على استقطابِ سائقينَ
--   وعملاءَ، والإدارةُ تعرفُ مصدرَ كلِّ مستخدمٍ وتتابعُ إنجازاتِهِ واشتراكاتِهِ
--   ومكافآتِهِ. المقياسُ: المستخدمُ الحقيقيُّ الذي سجّلَ وأكملَ العملياتِ بنجاح،
--   لا الضغطةُ على الرابطِ ولا التسجيلُ وحده.
-- الحالة: منفَّذ فعلياً — 2026-11-10.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/referral/*` · دوالُّ `20261110120100`
-- ملاحظات مستقبلية: الحملاتُ والكوبوناتُ (`referral_campaigns`) جاهزةُ المخططِ
--   وواجهتُها الإداريّةُ تُبنى لاحقاً؛ والقواعدُ التجاريّةُ كلُّها في
--   `platform_settings` لا في الشيفرةِ (القاعدة 0.3).
--
-- ## القواعدُ الحاكمةُ المطبَّقةُ هنا
--   - (0.3) لا قيمةً تجاريّةً في الشيفرة: العتباتُ والنسبُ والمبالغُ تُقرأُ من
--     `platform_settings` لحظةَ التنفيذ.
--   - (0.4) كلُّ جدولٍ يحملُ `city_id`.
--   - (0.5) كلُّ عمليةٍ حرجةٍ عبرَ RPC ذرّيٍّ (ملفُّ `20261110120100`).
--   - الإسنادُ First-Touch: أولُّ إحالةٍ صالحةٍ قبلَ التسجيلِ تُثبَّتُ ولا تُبدَّلُ
--     بفتحِ رابطٍ آخر، والتصحيحُ للإدارةِ وحدها عبرَ `referral_reassign_attribution`
--     مع سجلِّ تدقيق.
--
-- ## التراجع (آمن)
--   جداولُ جديدةٌ فارغةٌ لا يمسُّها شيءٌ من الشيفرةِ الحاليّة، فحذفُها بالترتيبِ
--   العكسيِّ كافٍ:
--     drop table if exists referral_audit_log, referral_campaigns,
--       commission_payouts, commission_ledger, referral_subscription_events,
--       referral_order_events, referral_progress, referral_attributions,
--       referral_visits, referral_codes, referral_marketers cascade;
--     drop type if exists referral_marketer_kind, referral_channel,
--       referral_attribution_status, commission_kind, commission_status;
-- ============================================================================

-- ----------------------------------------------------------------------------
-- الأنواعُ المعدودة
-- ----------------------------------------------------------------------------
do $$ begin
  create type referral_marketer_kind as enum ('driver', 'independent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type referral_channel as enum ('landing', 'bot_driver', 'bot_rider', 'miniapp_direct');
exception when duplicate_object then null; end $$;

do $$ begin
  create type referral_attribution_status as enum ('active', 'reassigned', 'removed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type commission_kind as enum
    ('driver_qualification', 'customer_qualification', 'first_subscription', 'renewal');
exception when duplicate_object then null; end $$;

do $$ begin
  create type commission_status as enum
    ('pending', 'under_review', 'approved', 'payable', 'paid', 'reversed', 'rejected');
exception when duplicate_object then null; end $$;

-- ----------------------------------------------------------------------------
-- 1) referral_marketers — المسوّقون: سائقٌ شريكٌ أو مسوّقٌ مستقلّ
--    الهويّةُ منفصلةٌ عن حسابِ السائقِ/العميل: السائقُ الشريكُ يُربطُ بـdriver_id
--    (تُنشأُ سجلّتُهُ آليّاً عندَ اعتمادِهِ)، والمستقلُّ يحملُ هويّةَ تيليجرامِ
--    وحدها. لا يُخلطُ السجلُّ بحسابِ المستخدمِ في `users`.
-- ----------------------------------------------------------------------------
create table if not exists referral_marketers (
  id                uuid primary key default gen_random_uuid(),
  city_id           uuid not null references cities(id),
  kind              referral_marketer_kind not null,
  -- سائقٌ شريكٌ: سجلُّهُ مربوطٌ بالسائقِ نفسِهِ (فصلُ الصلاحيّاتِ في التطبيقِ).
  driver_id         uuid references drivers(id) on delete set null,
  -- هويّةُ تيليجرامِ للمسوّقِ المستقلِّ (وللسائقِ أيضاً للوصولِ إلى لوحتِهِ منَ البوت).
  telegram_id       bigint not null,
  telegram_username text,
  full_name         text not null,
  email             text,
  phone             text,
  -- terms_accepted_at: موافقةُ المسوّقِ على شروطِ البرنامجِ — لا رابطَ بلاها للمستقلِّ.
  terms_accepted_at timestamptz,
  status            text not null default 'active'
                    check (status in ('active', 'suspended', 'pending_review')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint referral_marketers_driver_unique unique (driver_id),
  constraint referral_marketers_telegram_unique unique (telegram_id)
);
create trigger referral_marketers_set_updated_at before update on referral_marketers
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 2) referral_codes — كودُ الإحالةِ: قصيرٌ آمنٌ [A-Z0-9] بلا محارفَ ملتبسةٍ،
--    يليقُ بقيودِ start_param في تيليجرام (64 محرفاً: `ref_<CODE>`).
-- ----------------------------------------------------------------------------
create table if not exists referral_codes (
  id          uuid primary key default gen_random_uuid(),
  city_id     uuid not null references cities(id),
  marketer_id uuid not null references referral_marketers(id) on delete cascade,
  code        text not null unique check (code ~ '^[A-Z0-9]{5,10}$'),
  status      text not null default 'active' check (status in ('active', 'retired')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- كودٌ فعّالٌ واحدٌ لكلِّ مسوّقٍ في كلِّ وقتٍ.
create trigger referral_codes_set_updated_at before update on referral_codes
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 3) referral_visits — سجلُّ الزياراتِ التحليليّ: كلُّ ضغطةٍ على رابطِ مسوّقٍ
--    (صفحةُ الهبوط، بدءُ البوتِ بحمولةِ الإحالة، فتحُ الميني‌آبِ برابطٍ مباشر).
--    لا يُخلطُ هذا العدُّ بالمستخدمينَ المسجَّلين: مؤشّرُ «زياراتٌ دونَ تسجيلٍ»
--    يُحسبُ منه. الزيارةُ لا تُنشئُ إحالةً ولا مكافأةً.
-- ----------------------------------------------------------------------------
create table if not exists referral_visits (
  id            uuid primary key default gen_random_uuid(),
  city_id       uuid not null references cities(id),
  code          text not null,
  channel       referral_channel not null,
  -- الهدفُ الذي قصدهَ الرابطُ: driver / customer / null (الرابطُ الموحّد).
  target        text check (target is null or target in ('driver', 'customer')),
  -- بصمةُ الزائرِ (تجزئةُ ip+ua بملحٍّ على الخادم) — لتمييزِ الزياراتِ الفريدةِ
  -- يوماً بيوماً دونَ تخزينِ عنوانٍ صريح. لا بياناتٍ شخصيّةٍ هنا.
  visitor_hash  text,
  telegram_id   bigint,
  campaign_key  text,
  created_at    timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 4) referral_attributions — تثبيتُ مصدرِ الإحالةِ: صفٌّ واحدٌ لكلِّ مستخدمٍ
--    (قيدُ التفرّدِ على user_id) — First-Touch: لا يُبدَّلُ بفتحِ رابطٍ آخر،
--    والتصحيحُ للإدارةِ وحدها (status='reassigned' + سجلُّ تدقيقٍ لا حذف).
-- ----------------------------------------------------------------------------
create table if not exists referral_attributions (
  id            uuid primary key default gen_random_uuid(),
  city_id       uuid not null references cities(id),
  -- التفرّدُ فعّالٌ فقط (فهرسٌ جزئيٌّ في ملفِّ الفهارسِ): إسنادٌ فعّالٌ واحدٌ لكلِّ
  -- مستخدمٍ، وتاريخُ الإسناداتِ المُصحَّحةِ (reassigned) يبقى مقروءاً بلا حذفٍ.
  user_id       uuid not null references users(id) on delete cascade,
  marketer_id   uuid not null references referral_marketers(id) on delete restrict,
  code          text not null,
  -- نوعُ المستخدمِ المُحالِ وقتَ التسجيلِ: سائقٌ أو عميلٌ (شخصٌ يحملُ الدورينِ
  -- يُسندُ مرةً واحدةً — قيدُ التفرّدِ على user_id يمنعُ تكرارَ مكافأةِ الشخصِ نفسِه).
  kind          text not null check (kind in ('driver', 'customer')),
  source        referral_channel not null,
  campaign_key  text,
  status        referral_attribution_status not null default 'active',
  attributed_at timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger referral_attributions_set_updated_at before update on referral_attributions
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 5) referral_progress — تقدُّمُ الإنجازِ لكلِّ إحالةٍ: عدّادُ الطلباتِ المكتملةِ
--    والنصابُ المطلوبُ (لقطةٌ منَ الإعداداتِ وقتَ الإنشاء) ولحظةُ التأهُّل.
-- ----------------------------------------------------------------------------
create table if not exists referral_progress (
  id               uuid primary key default gen_random_uuid(),
  city_id          uuid not null references cities(id),
  attribution_id   uuid not null unique references referral_attributions(id) on delete cascade,
  required_orders  integer not null check (required_orders > 0),
  completed_orders integer not null default 0 check (completed_orders >= 0),
  qualified_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger referral_progress_set_updated_at before update on referral_progress
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 6) referral_order_events — إثباتُ كلِّ طلبٍ مكتملٍ يُحتسبُ: صفٌّ واحدٌ لكلِّ
--    طلبٍ (قيدُ التفرّدِ على order_id) — إعادةُ الحدثِ أو تزامنُهُ لا يزيدُ
--    العدّادَ مرتين. الطلبُ الملغى والفاشلُ لا يصلُ هنا أصلاً.
-- ----------------------------------------------------------------------------
create table if not exists referral_order_events (
  id              uuid primary key default gen_random_uuid(),
  city_id         uuid not null references cities(id),
  attribution_id  uuid not null references referral_attributions(id) on delete cascade,
  -- إثباتٌ واحدٌ لكلِّ (إسنادٍ، طلبٍ): الطلبُ الواحدُ لا يُعَدُّ مرتينِ لنفسِ
  -- الإسنادِ مهما تكرّرَ الحدثُ أو تزامنَ، لكنّهُ قد يُحتسبُ للطرفينِ (عميلٍ
  -- مُحالٍ وسائقٍ مُحالٍ) لأنّ لكلٍّ منهما إسناداً مستقلّاً — القيدُ في الفهارسِ.
  order_id        uuid not null references orders(id) on delete cascade,
  side            text not null check (side in ('customer', 'driver')),
  completed_at    timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 7) referral_subscription_events — لقطةُ كلِّ دفعةِ اشتراكٍ ناجحةٍ تخصُّ
--    سائقاً مُحالاً: أولُ دفعةٍ أم تجديدٌ، ومبلغُها وعملتُها ومرجعُ الفاتورة.
-- ----------------------------------------------------------------------------
create table if not exists referral_subscription_events (
  id             uuid primary key default gen_random_uuid(),
  city_id        uuid not null references cities(id),
  attribution_id uuid not null references referral_attributions(id) on delete cascade,
  driver_id      uuid not null references drivers(id) on delete cascade,
  subscription_id uuid references subscriptions(id) on delete set null,
  invoice_id     uuid,
  is_first_paid  boolean not null,
  amount         numeric(10,2) not null,
  currency       text not null default 'SAR',
  created_at     timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 8) commission_ledger — الدفترُ الماليُّ: كلُّ استحقاقٍ معاملةٌ موثّقةٌ برقمٍ
--    فريدٍ وحالةٍ ودورةِ حياةٍ (pending → under_review → approved → payable →
--    paid / reversed / rejected). لا يُعدَّلُ رصيدٌ بلا صفٍّ هنا.
-- ----------------------------------------------------------------------------
create table if not exists commission_ledger (
  id               uuid primary key default gen_random_uuid(),
  city_id          uuid not null references cities(id),
  marketer_id      uuid not null references referral_marketers(id) on delete restrict,
  attribution_id   uuid not null references referral_attributions(id) on delete restrict,
  kind             commission_kind not null,
  reason           text not null default '',
  amount           numeric(10,2) not null check (amount > 0),
  currency         text not null default 'SAR',
  status           commission_status not null default 'pending',
  -- أهليّةُ الصرفِ النقديِّ: تُحسبُ لحظةَ الاستحقاقِ من إعدادِ مهلةِ الصرفِ
  -- (٦ أشهرٍ لمكافآتِ السائقِ الشريكِ و٤ للمسوّقِ المستقلِّ — قرارُ المالكِ
  -- 2026-11-10). الدفعُ النقديُّ لا يسبقُها؛ واستبدالُ السائقِ برصيدِ اشتراكٍ
  -- مسارٌ آخرُ لا ينتظرُها متى اعتمدتِ الإدارةُ الاستحقاقَ.
  eligible_at      timestamptz not null default now(),
  order_id         uuid references orders(id) on delete set null,
  subscription_id  uuid references subscriptions(id) on delete set null,
  payment_ref      text,
  decided_by       text,
  decided_at       timestamptz,
  paid_at          timestamptz,
  payout_id        uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- منعُ التكرارِ: استحقاقٌ واحدٌ لكلِّ (إحالة، نوع) في تأهُّلِ السائقِ والعميل،
-- واستحقاقٌ واحدٌ لكلِّ (إحالة، نوع، فاتورة) في عمولاتِ الاشتراك.
create trigger commission_ledger_set_updated_at before update on commission_ledger
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 9) commission_payouts — الصرفُ: دفعةٌ واحدةٌ تجمعُ بنوداً معتمدةً لمسوّقٍ.
-- ----------------------------------------------------------------------------
create table if not exists commission_payouts (
  id          uuid primary key default gen_random_uuid(),
  city_id     uuid not null references cities(id),
  marketer_id uuid not null references referral_marketers(id) on delete restrict,
  amount      numeric(10,2) not null check (amount > 0),
  currency    text not null default 'SAR',
  status      text not null default 'pending'
              check (status in ('pending', 'processing', 'paid', 'failed', 'cancelled')),
  method      text,
  notes       text,
  paid_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger commission_payouts_set_updated_at before update on commission_payouts
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 10) referral_campaigns — الحملاتُ التسويقيّةُ (المخططُ جاهزٌ والواجهةُ لاحقاً):
--     ميزانيّةٌ قصوى ومنطقةٌ ومدّةٌ وربطٌ بمسوّقٍ أو مجموعة. رابطُ الحملةِ يحملُ
--     campaign_key فتُنسبُ الزيارةُ والتسجيلُ إليها دونَ أن يغيّرَ كوبونٌ المسوّقَ
--     المثبَّتَ مسبقاً.
-- ----------------------------------------------------------------------------
create table if not exists referral_campaigns (
  id            uuid primary key default gen_random_uuid(),
  city_id       uuid not null references cities(id),
  key           text not null unique check (key ~ '^[a-z0-9_]{3,32}$'),
  name_ar       text not null,
  target        text not null default 'both' check (target in ('driver', 'customer', 'both')),
  marketer_id   uuid references referral_marketers(id) on delete set null,
  budget_amount numeric(10,2),
  budget_currency text not null default 'SAR',
  area_label    text,
  starts_at     timestamptz,
  ends_at       timestamptz,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger referral_campaigns_set_updated_at before update on referral_campaigns
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------------------
-- 11) referral_audit_log — تدقيقُ العمليّاتِ الحسّاسةِ: إعادةُ الإسنادِ وتغييرُ
--     حالاتِ الدفترِ وإيقافُ مسوّقٍ — بهويّةِ المنفِّذِ والسببِ والوقتِ.
-- ----------------------------------------------------------------------------
create table if not exists referral_audit_log (
  id          uuid primary key default gen_random_uuid(),
  city_id     uuid not null references cities(id),
  actor       text not null,
  action      text not null,
  entity      text not null,
  entity_id   text,
  details     jsonb,
  reason      text,
  created_at  timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- RLS — الجداولُ كلُّها للبوّابةِ (service_role) وحدها: لا سياسةَ عامّةَ،
--   فلا يقرأُها عميلٌ ولا يكتبُ فيها إلا عبرَ الدوالِّ المعرّفةِ أدناه.
-- ----------------------------------------------------------------------------
alter table referral_marketers        enable row level security;
alter table referral_codes            enable row level security;
alter table referral_visits           enable row level security;
alter table referral_attributions     enable row level security;
alter table referral_progress         enable row level security;
alter table referral_order_events     enable row level security;
alter table referral_subscription_events enable row level security;
alter table commission_ledger         enable row level security;
alter table commission_payouts        enable row level security;
alter table referral_campaigns        enable row level security;
alter table referral_audit_log        enable row level security;

-- وسحبُ الامتيازاتِ منَ الأدوارِ العامةِ (`anon` و`authenticated`): لا يقرأُ
-- مجهولٌ جدولاً من جداولِ الإحالةِ — البوّابةُ وحدها تنادي القاعدةَ بجلسةٍ.
revoke all on referral_marketers         from anon, authenticated;
revoke all on referral_codes             from anon, authenticated;
revoke all on referral_visits            from anon, authenticated;
revoke all on referral_attributions      from anon, authenticated;
revoke all on referral_progress          from anon, authenticated;
revoke all on referral_order_events      from anon, authenticated;
revoke all on referral_subscription_events from anon, authenticated;
revoke all on commission_ledger          from anon, authenticated;
revoke all on commission_payouts         from anon, authenticated;
revoke all on referral_campaigns         from anon, authenticated;
revoke all on referral_audit_log         from anon, authenticated;

-- ----------------------------------------------------------------------------
-- توسيعُ `entry_kind` في دفترِ محفظةِ الاشتراكِ بقيمةِ `referral_reward`
-- (مكافأةُ إحالةٍ تُستبدلُ برصيدِ اشتراكٍ — قرارُ المالكِ 2026-11-10).
-- الإزالةُ ثمَّ الإضافةُ بالاسمِ نفسِه داخلَ حارسٍ (نمطُ `WR-34`/`WR-44`):
-- القائمةُ مجموعةٌ فائقةٌ تحوي القديمَ كلَّه فلا صفَّ قائمٌ يُرفَضُ، والتثبيتُ
-- في `20261110120200`.
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint
              where conrelid = 'subscription_wallet_entries'::regclass
                and conname = 'subscription_wallet_entries_entry_kind_check') then
    alter table subscription_wallet_entries drop constraint subscription_wallet_entries_entry_kind_check;
  end if;
  alter table subscription_wallet_entries add constraint subscription_wallet_entries_entry_kind_check
    check (entry_kind in (
      'subscription_top_up','subscription_refund','subscription_charge',
      'administrative_system_error_adjustment','referral_reward'
    )) not valid;
end
$$;
