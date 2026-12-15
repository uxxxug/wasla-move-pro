-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-91 — نموذجُ اشتراكاتِ مقدّمي الخدمةِ لكلِّ الفئات (التوجيه §5.3 و§8.5)،
--   لا للسائقِ وحدَه: النقلُ والتوصيلُ وكلُّ مزوّدي «استكشف» (أصحابُ المركباتِ والسطحاتِ
--   والمعدّاتِ، ومقدّمو الخدماتِ الميدانيّة، والمنشآتُ والأساطيل)، وأيُّ فئةٍ تُضافُ لاحقًا
--   صفًّا في `provider_types` بلا هجرة.
--
-- ## الجداول (كلُّها تحملُ `city_id` — القاعدة 0.4)
--   • `provider_types`                     — فئاتُ المزوّدين، مرجعيّةٌ قابلةٌ للتوسّع، تُزرَعُ لكلِّ مدينة.
--   • `provider_subscription_plans`        — الخطط: الفئة، والدورة، والامتيازات، وحدودُ الاستخدام،
--                                            والتجربةُ والإمهالُ وإعادةُ المحاولة، والسعرُ — كلُّها فارغة.
--   • `provider_subscriptions`             — اشتراكُ مزوّدٍ بخطّة، بلقطةٍ من شروطِها وقتَ البدء.
--   • `provider_subscription_usage`        — عدّادُ استخدامٍ لكلِّ مقياسٍ في كلِّ دورة.
--   • `provider_subscription_payment_results` — نتيجةُ كلِّ محاولةِ دفعٍ مرّةً (لا-تكرارُ طبقةِ الدفع).
--   • `provider_subscription_events`       — سجلُّ تدقيقٍ للإلحاقِ فقط (لا تعديلَ ولا حذفَ ولا تفريغ).
--   • `provider_subscription_ledger_intents` — خطّافُ دفترِ `move_pro` في محرّكِ CORE الماليّ
--                                            (`core.finance.v1`، ADR 0029 في CORE): قيدٌ مقصودٌ بمفتاحِ
--                                            لا-تكرارٍ فريدٍ، لا يُرسَلُ اليومَ إلى أيِّ مكان.
--
-- ## لا أسعارَ ولا قيمَ تجاريّة (§2.1، القاعدة 0.3، التوجيه §5.3)
--   الخطّةُ تُنشأُ `draft` و`is_active = false`، وسعرُها وعملتُها ومدّةُ تجربتِها وإمهالُها
--   وعددُ محاولاتِها وفاصلُها وحدودُ استخدامِها **فارغة**. ولا تُزرَعُ خطّةٌ واحدة.
--   والاعتمادُ (`approve_provider_plan`) يرفضُ أيَّ حقلٍ فارغٍ ويطلبُ مرجعَ موافقةِ المالك؛
--   والتفعيلُ (`set_provider_plan_active`) يرفضُ غيرَ المعتمَد. فلا اشتراكَ ممكنٌ قبلَ قرارِ مالك.
--
-- ## دورةُ الحياة
--   `pending_payment` → `active` (دفعٌ ناجح)، `trialing` → `pending_payment` (انتهاءُ التجربة)،
--   `active` → `past_due` (انتهاءُ الدورة) → `active` (تجديدٌ ناجح) أو `expired` (استنفادُ المحاولات
--   أو انقضاءُ الإمهال)، `active`/`trialing` ⇄ `paused` (يحفظُ الباقيَ من الدورة)، وأيُّ غيرِ نهائيٍّ →
--   `cancelled`. و`cancelled`/`expired` نهائيّتان. والانتقالُ في دوالَّ تقفلُ الصفَّ `for update`،
--   ويُكتَبُ في سجلِّ الإلحاقِ في المعاملةِ نفسِها.
--
-- ## الامتيازُ والاستخدام
--   الامتيازُ يُقرأُ من لقطةِ الاشتراكِ لا من الخطّةِ الحيّة (تعديلُ الخطّةِ لا يمسُّ مشتركًا قائمًا).
--   `consume_provider_usage` تقفلُ الاشتراكَ وتزيدُ العدّادَ أو ترفضُ `USAGE_LIMIT_EXCEEDED` —
--   تحتَ التزامنِ لا يتجاوزُ مجموعُ المقبولِ الحدّ (مُثبَتٌ على PostgreSQL حقيقيّ).
--
-- ## توافقُ اشتراكِ السائقِ القائم
--   جدولُ `subscriptions` ودوالُّه ومساراتُه **لا تُمسّ**، ويبقى المرجعَ للسائقِ حتّى قرارِ انتقالٍ
--   من المالك. والعرضُ `provider_subscriptions_legacy_driver` يقرؤه بالشكلِ العامّ، و
--   `provider_subscription_entitled` تجمعُ المصدرَين (السائقُ القديمُ ← `transport_driver`/
--   `delivery_courier` بحسبِ `plan`). و`legacy_subscription_id` يربطُ اشتراكًا عامًّا بأصلِه عندَ الترحيل.
--
-- ## التراجع (آمنٌ قبلَ أيِّ كتابةٍ حقيقيّة)
--   `drop function` لدوالِّ `provider_*` وعرضِ `provider_subscriptions_legacy_driver`، ثمّ
--   `drop trigger cities_seed_provider_types on cities`، ثمّ `drop table` للجداولِ السبعةِ بترتيبٍ عكسيّ.
--   لا جدولَ قائمٌ يتغيّر.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `tests/integration/provider-subscriptions-db.test.ts` (لا مسارَ HTTP ولا عاملَ في هذه الشريحة).
-- ============================================================================

-- (١) فئاتُ المزوّدين -------------------------------------------------------------------
create table if not exists provider_types (
  city_id      uuid not null references cities(id) on delete cascade,
  code         text not null,
  label_ar     text not null,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  constraint provider_types_pkey primary key (city_id, code),
  constraint provider_types_code_valid check (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint provider_types_label_valid check (length(btrim(label_ar)) between 1 and 80)
);
alter table provider_types enable row level security;
revoke all on table provider_types from public, anon, authenticated;
comment on table provider_types is
  'WR-91: فئاتُ مقدّمي الخدمةِ للاشتراك — مرجعيّةٌ قابلةٌ للتوسّع بلا هجرة. KEEP / MOVE.';

-- الفئاتُ تصنيفٌ لا قيمةٌ تجاريّة: من قائمةِ «استكشف» في التوجيه §5.4 ومن خطّتَي السائقِ القائمتَين.
create or replace function seed_provider_types(p_city_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $fn$
  insert into provider_types (city_id, code, label_ar) values
    (p_city_id, 'transport_driver',       'سائقُ نقلِ الركّاب'),
    (p_city_id, 'delivery_courier',       'مقدّمُ التوصيل'),
    (p_city_id, 'vehicle_owner',          'صاحبُ سيّارةٍ أو شاحنةٍ أو دراجة'),
    (p_city_id, 'equipment_owner',        'صاحبُ سطحةٍ أو معدّات'),
    (p_city_id, 'field_service_provider', 'مقدّمُ خدمةٍ ميدانيّة'),
    (p_city_id, 'business_provider',      'منشأةٌ أو أسطول')
  on conflict (city_id, code) do nothing;
$fn$;
revoke all on function seed_provider_types(uuid) from public, anon, authenticated;

create or replace function cities_seed_provider_types_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  perform seed_provider_types(new.id);
  return null;
end;
$fn$;
revoke all on function cities_seed_provider_types_after_insert() from public, anon, authenticated;

drop trigger if exists cities_seed_provider_types on cities;
create trigger cities_seed_provider_types
  after insert on cities
  for each row execute function cities_seed_provider_types_after_insert();

select seed_provider_types(c.id) from cities c;

-- (٢) الخطط --------------------------------------------------------------------------------
-- كلُّ قيمةٍ تجاريّةٍ عمودٌ قابلٌ للفراغ؛ والاعتمادُ وحدَه يملؤها بمرجعِ موافقة.
create table if not exists provider_subscription_plans (
  id                    uuid primary key default gen_random_uuid(),
  city_id               uuid not null references cities(id),
  code                  text not null,
  provider_type         text not null,
  label_ar              text not null,
  status                text not null default 'draft',
  is_active             boolean not null default false,
  billing_interval      text not null,
  billing_interval_count integer not null default 1,
  -- القيمُ التجاريّة: فارغةٌ حتّى يعتمدَها المالك.
  price_minor           bigint,
  currency              text,
  trial_days            integer,
  grace_hours           integer,
  max_payment_retries   integer,
  retry_interval_hours  integer,
  -- `{"<entitlement>": true}` و`{"<metric>": <max | null>}` — بدلالةِ CORE (ADR 0013):
  -- `null` ممنوحٌ بلا عدّاد، و`0` لا شيءَ صراحةً؛ والمفاتيحُ نصوصٌ معتمةٌ لا أعمدة.
  entitlements          jsonb not null default '{}'::jsonb,
  usage_limits          jsonb not null default '{}'::jsonb,
  -- خطّةُ CORE المقابلة (`POST /v1/plans`، ADR 0013) حينَ يُنقَلُ المصدرُ إليه — فارغٌ اليوم.
  core_plan_id          uuid,
  approval_ref          text,
  approved_by           text,
  approved_at           timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint provider_subscription_plans_code_unique unique (city_id, code),
  constraint provider_subscription_plans_type_fk
    foreign key (city_id, provider_type) references provider_types(city_id, code),
  constraint provider_subscription_plans_code_valid check (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint provider_subscription_plans_label_valid check (length(btrim(label_ar)) between 1 and 80),
  constraint provider_subscription_plans_status_valid
    check (status in ('draft', 'approved', 'retired')),
  constraint provider_subscription_plans_interval_valid
    check (billing_interval in ('day', 'week', 'month', 'year')),
  constraint provider_subscription_plans_interval_count_valid
    check (billing_interval_count between 1 and 36),
  constraint provider_subscription_plans_price_valid check (price_minor is null or price_minor >= 0),
  constraint provider_subscription_plans_currency_valid
    check (currency is null or currency ~ '^[A-Z]{3}$'),
  constraint provider_subscription_plans_terms_valid check (
    (trial_days is null or trial_days >= 0)
    and (grace_hours is null or grace_hours >= 0)
    and (max_payment_retries is null or max_payment_retries >= 0)
    and (retry_interval_hours is null or retry_interval_hours >= 1)
  ),
  constraint provider_subscription_plans_entitlements_object
    check (jsonb_typeof(entitlements) = 'object'),
  constraint provider_subscription_plans_limits_object check (jsonb_typeof(usage_limits) = 'object'),
  -- المعتمَدُ مكتملُ الشروطِ وله مرجعُ موافقة؛ والمفعَّلُ معتمَدٌ حتمًا.
  constraint provider_subscription_plans_approved_complete check (
    status <> 'approved' or (
      price_minor is not null and currency is not null and trial_days is not null
      and grace_hours is not null and max_payment_retries is not null
      and retry_interval_hours is not null
      and approval_ref is not null and approved_by is not null and approved_at is not null
    )
  ),
  constraint provider_subscription_plans_active_approved
    check (not is_active or status = 'approved')
);
alter table provider_subscription_plans enable row level security;
revoke all on table provider_subscription_plans from public, anon, authenticated;
comment on table provider_subscription_plans is
  'WR-91: خططُ اشتراكِ المزوّدين — draft وغيرُ مفعَّلةٍ وبلا سعرٍ حتّى موافقةِ المالك. KEEP / MOVE.';

-- (٣) الاشتراكات -------------------------------------------------------------------------
create table if not exists provider_subscriptions (
  id                     uuid primary key default gen_random_uuid(),
  city_id                uuid not null references cities(id),
  provider_ref           text not null,
  provider_type          text not null,
  plan_id                uuid not null references provider_subscription_plans(id),
  status                 text not null,
  -- لقطةُ شروطِ الخطّةِ وقتَ البدء.
  terms                  jsonb not null,
  trial_ends_at          timestamptz,
  current_period_start   timestamptz,
  current_period_end     timestamptz,
  paused_at              timestamptz,
  paused_remaining       interval,
  paused_from            text,
  cancel_at_period_end   boolean not null default false,
  payment_attempts       integer not null default 0,
  next_retry_at          timestamptz,
  -- مرجعُ اشتراكِ السائقِ القائمِ عندَ الترحيل — **بلا مفتاحٍ أجنبيٍّ عمدًا**: مفتاحٌ إلى `subscriptions`
  -- يصلُ هذا العنقودَ بسلسلةِ `users → drivers → subscriptions`، فيمتدُّ `truncate … cascade` عليها
  -- إلى سجلِّ الإلحاقِ فيرفضُه حارسُه. والربطُ يُقرأُ بالعرضِ `provider_subscriptions_legacy_driver`.
  legacy_subscription_id uuid,
  -- اشتراكُ CORE المقابل (`POST /v1/subscriptions`) حينَ يصيرُ CORE المصدر — فارغٌ اليوم.
  core_subscription_id   uuid,
  idempotency_key        text not null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint provider_subscriptions_type_fk
    foreign key (city_id, provider_type) references provider_types(city_id, code),
  constraint provider_subscriptions_provider_valid
    check (length(btrim(provider_ref)) between 1 and 200),
  constraint provider_subscriptions_status_valid check (status in (
    'pending_payment', 'trialing', 'active', 'past_due', 'paused', 'cancelled', 'expired'
  )),
  constraint provider_subscriptions_terms_object check (jsonb_typeof(terms) = 'object'),
  constraint provider_subscriptions_attempts_valid check (payment_attempts >= 0),
  constraint provider_subscriptions_paused_coherent check (
    (status = 'paused') = (paused_at is not null)
    and (status = 'paused') = (paused_remaining is not null)
    and (status = 'paused') = (paused_from is not null)
  ),
  constraint provider_subscriptions_paused_from_valid
    check (paused_from is null or paused_from in ('active', 'trialing')),
  constraint provider_subscriptions_idempotency_valid
    check (length(btrim(idempotency_key)) between 1 and 200),
  constraint provider_subscriptions_idempotency_unique unique (idempotency_key),
  -- اشتراكٌ حيٌّ واحدٌ لكلِّ مزوّدٍ في كلِّ فئة؛ قيدٌ استبعاديٌّ جزئيٌّ يحملُ فهرسَه في الجدولِ نفسِه.
  constraint provider_subscriptions_one_live exclude using btree (
    city_id with =, provider_ref with =, provider_type with =
  ) where (status in ('pending_payment', 'trialing', 'active', 'past_due', 'paused'))
);
alter table provider_subscriptions enable row level security;
revoke all on table provider_subscriptions from public, anon, authenticated;
comment on table provider_subscriptions is
  'WR-91: اشتراكُ مزوّدٍ بخطّةٍ بلقطةِ شروطِها؛ واحدٌ حيٌّ لكلِّ مزوّدٍ وفئة. KEEP / MOVE.';

-- (٤) الاستخدام --------------------------------------------------------------------------
create table if not exists provider_subscription_usage (
  subscription_id uuid not null references provider_subscriptions(id) on delete cascade,
  city_id         uuid not null references cities(id),
  metric          text not null,
  period_start    timestamptz not null,
  used            bigint not null default 0,
  updated_at      timestamptz not null default now(),
  constraint provider_subscription_usage_pkey primary key (subscription_id, metric, period_start),
  constraint provider_subscription_usage_metric_valid check (metric ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint provider_subscription_usage_used_valid check (used >= 0)
);
alter table provider_subscription_usage enable row level security;
revoke all on table provider_subscription_usage from public, anon, authenticated;
comment on table provider_subscription_usage is
  'WR-91: عدّادُ استخدامِ امتيازٍ لكلِّ دورة؛ يُزادُ تحتَ قفلِ الاشتراك. KEEP / MOVE.';

-- نتائجُ الدفعِ المسجَّلة: مفتاحُ لا-تكرارٍ لكلِّ محاولةٍ من طبقةِ الدفع (webhook مكرَّرٌ لا يُكرِّرُ أثرًا).
create table if not exists provider_subscription_payment_results (
  subscription_id uuid not null references provider_subscriptions(id) on delete cascade,
  payment_ref     text not null,
  city_id         uuid not null references cities(id),
  succeeded       boolean not null,
  recorded_at     timestamptz not null default now(),
  constraint provider_subscription_payment_results_pkey primary key (subscription_id, payment_ref),
  constraint provider_subscription_payment_results_ref_valid
    check (length(btrim(payment_ref)) between 1 and 200)
);
alter table provider_subscription_payment_results enable row level security;
revoke all on table provider_subscription_payment_results from public, anon, authenticated;
comment on table provider_subscription_payment_results is
  'WR-91: نتيجةُ كلِّ محاولةِ دفعٍ لاشتراكِ مزوّدٍ مرّةً واحدة — مفتاحُ لا-تكرارِ طبقةِ الدفع. KEEP / MOVE.';

-- (٥) سجلُّ التدقيق ---------------------------------------------------------------------
create table if not exists provider_subscription_events (
  id              bigint generated always as identity primary key,
  city_id         uuid not null references cities(id),
  subscription_id uuid references provider_subscriptions(id) on delete set null,
  plan_id         uuid references provider_subscription_plans(id) on delete set null,
  action          text not null,
  from_status     text,
  to_status       text,
  actor           text not null,
  detail          jsonb not null default '{}'::jsonb,
  occurred_at     timestamptz not null default now(),
  constraint provider_subscription_events_action_valid check (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint provider_subscription_events_actor_valid check (length(btrim(actor)) between 1 and 200),
  constraint provider_subscription_events_detail_object check (jsonb_typeof(detail) = 'object')
);
alter table provider_subscription_events enable row level security;
revoke all on table provider_subscription_events from public, anon, authenticated;
comment on table provider_subscription_events is
  'WR-91: سجلُّ إلحاقٍ فقط لكلِّ تغييرٍ في خطّةٍ أو اشتراك؛ المشغّلُ يرفضُ التعديلَ والحذف. KEEP / MOVE.';

create or replace function provider_subscription_events_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $fn$
begin
  raise exception 'PROVIDER_SUBSCRIPTION_EVENTS_APPEND_ONLY' using errcode = 'P0001';
end;
$fn$;
revoke all on function provider_subscription_events_append_only() from public, anon, authenticated;

drop trigger if exists provider_subscription_events_no_update on provider_subscription_events;
create trigger provider_subscription_events_no_update
  before update or delete on provider_subscription_events
  for each row execute function provider_subscription_events_append_only();

drop trigger if exists provider_subscription_events_no_truncate on provider_subscription_events;
create trigger provider_subscription_events_no_truncate
  before truncate on provider_subscription_events
  for each statement execute function provider_subscription_events_append_only();

-- (٦) خطّافُ دفترِ move_pro ----------------------------------------------------------------
-- قيدٌ مقصودٌ للدفترِ `move_pro` في CORE. لا يُرسَلُ اليوم: CORE لم يُعلِنْ مسارَ HTTP للدفاتر
-- (`docs/finance-books.md` في CORE: «Wired to no route yet»). ومفتاحُ اللا-تكرارِ هوَ ما يُمرَّرُ
-- إلى `FinanceBooksService.post` فلا يُقيَّدُ الدفعُ مرّتَين.
create table if not exists provider_subscription_ledger_intents (
  id               uuid primary key default gen_random_uuid(),
  city_id          uuid not null references cities(id),
  subscription_id  uuid not null references provider_subscriptions(id),
  book             text not null default 'move_pro',
  kind             text not null,
  amount_minor     bigint not null,
  currency         text not null,
  source_reference text not null,
  idempotency_key  text not null,
  status           text not null default 'pending',
  core_journal_ref text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint provider_subscription_ledger_intents_book_valid check (book = 'move_pro'),
  constraint provider_subscription_ledger_intents_kind_valid
    check (kind in ('subscription_charge', 'subscription_refund')),
  constraint provider_subscription_ledger_intents_amount_valid check (amount_minor > 0),
  constraint provider_subscription_ledger_intents_currency_valid check (currency ~ '^[A-Z]{3}$'),
  constraint provider_subscription_ledger_intents_status_valid
    check (status in ('pending', 'posted', 'failed')),
  constraint provider_subscription_ledger_intents_posted_ref
    check ((status = 'posted') = (core_journal_ref is not null)),
  constraint provider_subscription_ledger_intents_key_unique unique (idempotency_key)
);
alter table provider_subscription_ledger_intents enable row level security;
revoke all on table provider_subscription_ledger_intents from public, anon, authenticated;
comment on table provider_subscription_ledger_intents is
  'WR-91: قيودٌ مقصودةٌ لدفترِ move_pro في CORE بمفتاحِ لا-تكرار؛ غيرُ مُرسَلةٍ حتّى يُعلِنَ CORE مسارَه. KEEP / MOVE.';

-- (٧) أدواتٌ داخليّة ---------------------------------------------------------------------
create or replace function provider_subscription_log(
  p_city_id uuid, p_subscription_id uuid, p_plan_id uuid, p_action text,
  p_from text, p_to text, p_actor text, p_detail jsonb
) returns void
language sql
security definer
set search_path = public, pg_temp
as $fn$
  insert into provider_subscription_events
    (city_id, subscription_id, plan_id, action, from_status, to_status, actor, detail)
  values (p_city_id, p_subscription_id, p_plan_id, p_action, p_from, p_to, p_actor,
          coalesce(p_detail, '{}'::jsonb));
$fn$;
revoke all on function provider_subscription_log(uuid, uuid, uuid, text, text, text, text, jsonb)
  from public, anon, authenticated;

create or replace function provider_plan_json(p provider_subscription_plans)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', p.id, 'city_id', p.city_id, 'code', p.code, 'provider_type', p.provider_type,
    'label_ar', p.label_ar, 'status', p.status, 'is_active', p.is_active,
    'billing_interval', p.billing_interval, 'billing_interval_count', p.billing_interval_count,
    'price_minor', p.price_minor, 'currency', p.currency, 'trial_days', p.trial_days,
    'grace_hours', p.grace_hours, 'max_payment_retries', p.max_payment_retries,
    'retry_interval_hours', p.retry_interval_hours, 'entitlements', p.entitlements,
    'usage_limits', p.usage_limits, 'approval_ref', p.approval_ref, 'approved_at', p.approved_at
  );
$fn$;
revoke all on function provider_plan_json(provider_subscription_plans) from public, anon, authenticated;

create or replace function provider_subscription_json(s provider_subscriptions)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', s.id, 'city_id', s.city_id, 'provider_ref', s.provider_ref,
    'provider_type', s.provider_type, 'plan_id', s.plan_id, 'status', s.status,
    'terms', s.terms, 'trial_ends_at', s.trial_ends_at,
    'current_period_start', s.current_period_start, 'current_period_end', s.current_period_end,
    'paused_at', s.paused_at, 'cancel_at_period_end', s.cancel_at_period_end,
    'payment_attempts', s.payment_attempts, 'next_retry_at', s.next_retry_at,
    'legacy_subscription_id', s.legacy_subscription_id
  );
$fn$;
revoke all on function provider_subscription_json(provider_subscriptions)
  from public, anon, authenticated;

create or replace function provider_interval(p_unit text, p_count integer)
returns interval
language sql
immutable
set search_path = public, pg_temp
as $fn$
  select make_interval(
    years  => case when p_unit = 'year'  then p_count else 0 end,
    months => case when p_unit = 'month' then p_count else 0 end,
    weeks  => case when p_unit = 'week'  then p_count else 0 end,
    days   => case when p_unit = 'day'   then p_count else 0 end
  );
$fn$;
revoke all on function provider_interval(text, integer) from public, anon, authenticated;

-- مفاتيحُ الامتيازاتِ والحدود: رموزٌ قانونيّة، والامتيازُ `true`، والحدُّ عددٌ صحيحٌ غيرُ سالبٍ أو `null`.
create or replace function provider_plan_terms_error(p_entitlements jsonb, p_limits jsonb)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $fn$
declare
  v_key text;
  v_val jsonb;
begin
  if p_entitlements is null or jsonb_typeof(p_entitlements) <> 'object'
     or p_limits is null or jsonb_typeof(p_limits) <> 'object' then
    return 'INVALID_PLAN_TERMS';
  end if;
  for v_key, v_val in select key, value from jsonb_each(p_entitlements) loop
    if v_key !~ '^[a-z][a-z0-9_]{1,63}$' or v_val <> 'true'::jsonb then
      return 'INVALID_PLAN_TERMS';
    end if;
  end loop;
  for v_key, v_val in select key, value from jsonb_each(p_limits) loop
    if v_key !~ '^[a-z][a-z0-9_]{1,63}$' then
      return 'INVALID_PLAN_TERMS';
    end if;
    if jsonb_typeof(v_val) <> 'null' and (
         jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric < 0
         or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)) then
      return 'INVALID_PLAN_TERMS';
    end if;
  end loop;
  return null;
end;
$fn$;
revoke all on function provider_plan_terms_error(jsonb, jsonb) from public, anon, authenticated;

-- (٨) إدارةُ الخطط ------------------------------------------------------------------------
-- تعريفُ خطّةٍ مسودّةٍ بلا أيِّ قيمةٍ تجاريّة.
create or replace function define_provider_plan(
  p_city_id uuid, p_code text, p_provider_type text, p_label_ar text,
  p_billing_interval text, p_billing_interval_count integer,
  p_entitlements jsonb, p_usage_limits jsonb, p_actor text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_plan  provider_subscription_plans;
  v_error text;
begin
  if p_city_id is null or p_actor is null or length(btrim(p_actor)) = 0
     or p_code is null or p_code !~ '^[a-z][a-z0-9_]{1,63}$'
     or p_label_ar is null or length(btrim(p_label_ar)) not between 1 and 80
     or p_billing_interval is null or p_billing_interval not in ('day', 'week', 'month', 'year')
     or p_billing_interval_count is null or p_billing_interval_count not between 1 and 36 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if not exists (select 1 from provider_types t
                  where t.city_id = p_city_id and t.code = p_provider_type and t.is_active) then
    return jsonb_build_object('ok', false, 'error', 'UNKNOWN_PROVIDER_TYPE');
  end if;
  v_error := provider_plan_terms_error(coalesce(p_entitlements, '{}'::jsonb),
                                       coalesce(p_usage_limits, '{}'::jsonb));
  if v_error is not null then
    return jsonb_build_object('ok', false, 'error', v_error);
  end if;
  insert into provider_subscription_plans
    (city_id, code, provider_type, label_ar, billing_interval, billing_interval_count,
     entitlements, usage_limits)
  values (p_city_id, p_code, p_provider_type, btrim(p_label_ar), p_billing_interval,
          p_billing_interval_count, coalesce(p_entitlements, '{}'::jsonb),
          coalesce(p_usage_limits, '{}'::jsonb))
  on conflict (city_id, code) do nothing
  returning * into v_plan;
  if v_plan.id is null then
    return jsonb_build_object('ok', false, 'error', 'PLAN_CODE_TAKEN');
  end if;
  perform provider_subscription_log(v_plan.city_id, null, v_plan.id, 'plan_defined',
                                    null, 'draft', p_actor, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'plan', provider_plan_json(v_plan));
end;
$fn$;
revoke all on function define_provider_plan(uuid, text, text, text, text, integer, jsonb, jsonb, text)
  from public, anon, authenticated;

-- اعتمادُ المالك: يملأُ القيمَ التجاريّةَ كلَّها بمرجعِ موافقة، ولا يُفعِّل.
create or replace function approve_provider_plan(
  p_plan_id uuid, p_price_minor bigint, p_currency text, p_trial_days integer,
  p_grace_hours integer, p_max_payment_retries integer, p_retry_interval_hours integer,
  p_usage_limits jsonb, p_approval_ref text, p_approved_by text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_plan  provider_subscription_plans;
  v_error text;
  v_limits jsonb;
begin
  select * into v_plan from provider_subscription_plans where id = p_plan_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_FOUND');
  end if;
  if v_plan.status <> 'draft' then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_DRAFT');
  end if;
  v_limits := coalesce(p_usage_limits, v_plan.usage_limits);
  v_error := provider_plan_terms_error(v_plan.entitlements, v_limits);
  if v_error is not null then
    return jsonb_build_object('ok', false, 'error', v_error);
  end if;
  if p_price_minor is null or p_currency is null or p_trial_days is null or p_grace_hours is null
     or p_max_payment_retries is null or p_retry_interval_hours is null
     or p_approval_ref is null or length(btrim(p_approval_ref)) = 0
     or p_approved_by is null or length(btrim(p_approved_by)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'PLAN_TERMS_INCOMPLETE');
  end if;
  begin
    update provider_subscription_plans
       set status = 'approved', price_minor = p_price_minor, currency = p_currency,
           trial_days = p_trial_days, grace_hours = p_grace_hours,
           max_payment_retries = p_max_payment_retries,
           retry_interval_hours = p_retry_interval_hours, usage_limits = v_limits,
           approval_ref = btrim(p_approval_ref), approved_by = btrim(p_approved_by),
           approved_at = now(), updated_at = now()
     where id = p_plan_id
     returning * into v_plan;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'error', 'INVALID_PLAN_TERMS');
  end;
  perform provider_subscription_log(v_plan.city_id, null, v_plan.id, 'plan_approved', 'draft',
    'approved', p_approved_by, jsonb_build_object('approval_ref', v_plan.approval_ref));
  return jsonb_build_object('ok', true, 'plan', provider_plan_json(v_plan));
end;
$fn$;
revoke all on function approve_provider_plan(uuid, bigint, text, integer, integer, integer, integer, jsonb, text, text)
  from public, anon, authenticated;

create or replace function set_provider_plan_active(p_plan_id uuid, p_active boolean, p_actor text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_plan provider_subscription_plans;
begin
  if p_active is null or p_actor is null or length(btrim(p_actor)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_plan from provider_subscription_plans where id = p_plan_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_FOUND');
  end if;
  if p_active and v_plan.status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_APPROVED');
  end if;
  update provider_subscription_plans set is_active = p_active, updated_at = now()
   where id = p_plan_id returning * into v_plan;
  perform provider_subscription_log(v_plan.city_id, null, v_plan.id,
    case when p_active then 'plan_activated' else 'plan_deactivated' end,
    null, null, p_actor, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'plan', provider_plan_json(v_plan));
end;
$fn$;
revoke all on function set_provider_plan_active(uuid, boolean, text) from public, anon, authenticated;

-- (٩) الاشتراك ------------------------------------------------------------------------------
create or replace function start_provider_subscription(
  p_city_id uuid, p_provider_ref text, p_plan_id uuid, p_idempotency_key text, p_now timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_plan     provider_subscription_plans;
  v_sub      provider_subscriptions;
  v_status   text;
  v_terms    jsonb;
begin
  if p_city_id is null or p_provider_ref is null or length(btrim(p_provider_ref)) not between 1 and 200
     or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 200
     or p_now is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_sub from provider_subscriptions where idempotency_key = p_idempotency_key;
  if found then
    if v_sub.city_id = p_city_id and v_sub.provider_ref = btrim(p_provider_ref)
       and v_sub.plan_id = p_plan_id then
      return jsonb_build_object('ok', true, 'created', false,
                                'subscription', provider_subscription_json(v_sub));
    end if;
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end if;
  -- `for share`: لا يُعطَّلُ ولا يُسحَبُ اعتمادُ الخطّةِ بينَ الفحصِ والإدراج.
  select * into v_plan from provider_subscription_plans
   where id = p_plan_id and city_id = p_city_id for share;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_FOUND');
  end if;
  if not v_plan.is_active or v_plan.status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_AVAILABLE');
  end if;
  v_terms := jsonb_build_object(
    'plan_code', v_plan.code, 'billing_interval', v_plan.billing_interval,
    'billing_interval_count', v_plan.billing_interval_count,
    'price_minor', v_plan.price_minor, 'currency', v_plan.currency,
    'trial_days', v_plan.trial_days, 'grace_hours', v_plan.grace_hours,
    'max_payment_retries', v_plan.max_payment_retries,
    'retry_interval_hours', v_plan.retry_interval_hours,
    'entitlements', v_plan.entitlements, 'usage_limits', v_plan.usage_limits,
    'approval_ref', v_plan.approval_ref);
  v_status := case when v_plan.trial_days > 0 then 'trialing' else 'pending_payment' end;
  begin
    insert into provider_subscriptions
      (city_id, provider_ref, provider_type, plan_id, status, terms, trial_ends_at,
       current_period_start, current_period_end, idempotency_key)
    values (p_city_id, btrim(p_provider_ref), v_plan.provider_type, v_plan.id, v_status, v_terms,
            case when v_status = 'trialing' then p_now + make_interval(days => v_plan.trial_days) end,
            case when v_status = 'trialing' then p_now end,
            case when v_status = 'trialing' then p_now + make_interval(days => v_plan.trial_days) end,
            p_idempotency_key)
    returning * into v_sub;
  exception
    when exclusion_violation then
      return jsonb_build_object('ok', false, 'error', 'ALREADY_SUBSCRIBED');
    when unique_violation then
      select * into v_sub from provider_subscriptions where idempotency_key = p_idempotency_key;
      if v_sub.city_id = p_city_id and v_sub.provider_ref = btrim(p_provider_ref)
         and v_sub.plan_id = p_plan_id then
        return jsonb_build_object('ok', true, 'created', false,
                                  'subscription', provider_subscription_json(v_sub));
      end if;
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end;
  perform provider_subscription_log(v_sub.city_id, v_sub.id, v_plan.id, 'subscription_started',
    null, v_status, v_sub.provider_ref, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'created', true,
                            'subscription', provider_subscription_json(v_sub));
end;
$fn$;
revoke all on function start_provider_subscription(uuid, text, uuid, text, timestamptz)
  from public, anon, authenticated;

-- نتيجةُ محاولةِ دفعٍ من طبقةِ الدفعِ الموحّدة (Tap/Moyasar). النجاحُ يفتحُ دورةً ويكتبُ قيدًا مقصودًا
-- لدفترِ move_pro بمفتاحِ المحاولةِ نفسِه؛ والفشلُ يُعِدُّ المحاولةَ التاليةَ أو يُنهي بعدَ استنفادِها.
create or replace function record_provider_subscription_payment(
  p_subscription_id uuid, p_payment_ref text, p_succeeded boolean, p_now timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_sub     provider_subscriptions;
  v_from    text;
  v_period  interval;
  v_start   timestamptz;
  v_max     integer;
  v_key     text;
begin
  if p_payment_ref is null or length(btrim(p_payment_ref)) not between 1 and 200
     or p_succeeded is null or p_now is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_sub from provider_subscriptions where id = p_subscription_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'SUBSCRIPTION_NOT_FOUND');
  end if;
  v_key := 'provider-subscription:' || v_sub.id::text || ':payment:' || btrim(p_payment_ref);
  -- إعادةُ تسليمِ النتيجةِ نفسِها (webhook مكرَّر) لا تُقيِّدُ ولا تُغيِّرُ شيئًا.
  if exists (select 1 from provider_subscription_payment_results r
              where r.subscription_id = v_sub.id and r.payment_ref = btrim(p_payment_ref)) then
    return jsonb_build_object('ok', true, 'replayed', true,
                              'subscription', provider_subscription_json(v_sub));
  end if;
  if v_sub.status not in ('pending_payment', 'past_due') then
    return jsonb_build_object('ok', false, 'error', 'PAYMENT_NOT_EXPECTED');
  end if;
  insert into provider_subscription_payment_results (subscription_id, payment_ref, city_id, succeeded)
  values (v_sub.id, btrim(p_payment_ref), v_sub.city_id, p_succeeded);
  v_from := v_sub.status;
  if p_succeeded then
    v_period := provider_interval(v_sub.terms ->> 'billing_interval',
                                  (v_sub.terms ->> 'billing_interval_count')::integer);
    -- التجديدُ يمتدُّ من نهايةِ الدورةِ السابقةِ لا من لحظةِ الدفع؛ والأوّلُ من لحظةِ الدفع.
    v_start := case when v_from = 'past_due' and v_sub.current_period_end is not null
                    then v_sub.current_period_end else p_now end;
    update provider_subscriptions
       set status = 'active', current_period_start = v_start,
           current_period_end = v_start + v_period, payment_attempts = 0,
           next_retry_at = null, updated_at = now()
     where id = v_sub.id returning * into v_sub;
    if (v_sub.terms ->> 'price_minor')::bigint > 0 then
      insert into provider_subscription_ledger_intents
        (city_id, subscription_id, kind, amount_minor, currency, source_reference, idempotency_key)
      values (v_sub.city_id, v_sub.id, 'subscription_charge', (v_sub.terms ->> 'price_minor')::bigint,
              v_sub.terms ->> 'currency', 'payment:' || btrim(p_payment_ref), v_key)
      on conflict (idempotency_key) do nothing;
    end if;
    perform provider_subscription_log(v_sub.city_id, v_sub.id, v_sub.plan_id, 'payment_succeeded',
      v_from, 'active', 'payment_layer', jsonb_build_object('payment_ref', btrim(p_payment_ref)));
  else
    v_max := (v_sub.terms ->> 'max_payment_retries')::integer;
    if v_sub.payment_attempts + 1 > v_max then
      update provider_subscriptions
         set status = 'expired', payment_attempts = v_sub.payment_attempts + 1,
             next_retry_at = null, updated_at = now()
       where id = v_sub.id returning * into v_sub;
    else
      update provider_subscriptions
         set status = 'past_due', payment_attempts = v_sub.payment_attempts + 1,
             next_retry_at = p_now + make_interval(
               hours => (v_sub.terms ->> 'retry_interval_hours')::integer),
             updated_at = now()
       where id = v_sub.id returning * into v_sub;
    end if;
    perform provider_subscription_log(v_sub.city_id, v_sub.id, v_sub.plan_id, 'payment_failed',
      v_from, v_sub.status, 'payment_layer',
      jsonb_build_object('payment_ref', btrim(p_payment_ref), 'attempt', v_sub.payment_attempts));
  end if;
  return jsonb_build_object('ok', true, 'replayed', false,
                            'subscription', provider_subscription_json(v_sub));
end;
$fn$;
revoke all on function record_provider_subscription_payment(uuid, text, boolean, timestamptz)
  from public, anon, authenticated;

-- طلبُ صاحبِ الاشتراك: إلغاءٌ فوريٌّ أو عندَ نهايةِ الدورة، وإيقافٌ مؤقّتٌ واستئناف.
create or replace function change_provider_subscription(
  p_subscription_id uuid, p_provider_ref text, p_action text, p_now timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_sub  provider_subscriptions;
  v_from text;
begin
  if p_action is null or p_action not in ('cancel_now', 'cancel_at_period_end', 'resume_renewal', 'pause', 'resume')
     or p_now is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_sub from provider_subscriptions where id = p_subscription_id for update;
  if not found or v_sub.provider_ref <> btrim(coalesce(p_provider_ref, '')) then
    return jsonb_build_object('ok', false, 'error', 'SUBSCRIPTION_NOT_FOUND');
  end if;
  v_from := v_sub.status;
  if v_from in ('cancelled', 'expired') then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;
  if p_action = 'cancel_now' then
    update provider_subscriptions
       set status = 'cancelled', paused_at = null, paused_remaining = null, paused_from = null,
           next_retry_at = null, updated_at = now()
     where id = v_sub.id returning * into v_sub;
  elsif p_action = 'cancel_at_period_end' then
    if v_from not in ('active', 'trialing') then
      return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
    end if;
    update provider_subscriptions set cancel_at_period_end = true, updated_at = now()
     where id = v_sub.id returning * into v_sub;
  elsif p_action = 'resume_renewal' then
    if v_from not in ('active', 'trialing') or not v_sub.cancel_at_period_end then
      return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
    end if;
    update provider_subscriptions set cancel_at_period_end = false, updated_at = now()
     where id = v_sub.id returning * into v_sub;
  elsif p_action = 'pause' then
    if v_from not in ('active', 'trialing') or v_sub.current_period_end is null
       or v_sub.current_period_end <= p_now then
      return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
    end if;
    -- الباقي من الدورةِ يُحفَظ، فلا يخسرُ المزوّدُ ما دفعَه ولا يكسبُ ما لم يدفعْه.
    update provider_subscriptions
       set status = 'paused', paused_at = p_now,
           paused_remaining = v_sub.current_period_end - p_now,
           paused_from = v_from, updated_at = now()
     where id = v_sub.id returning * into v_sub;
  else
    if v_from <> 'paused' then
      return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
    end if;
    update provider_subscriptions
       set status = paused_from,
           current_period_end = p_now + paused_remaining,
           trial_ends_at = case when paused_from = 'trialing'
                                then p_now + paused_remaining else trial_ends_at end,
           paused_at = null, paused_remaining = null, paused_from = null,
           updated_at = now()
     where id = v_sub.id returning * into v_sub;
  end if;
  perform provider_subscription_log(v_sub.city_id, v_sub.id, v_sub.plan_id, p_action,
    v_from, v_sub.status, v_sub.provider_ref, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'subscription', provider_subscription_json(v_sub));
end;
$fn$;
revoke all on function change_provider_subscription(uuid, text, text, timestamptz)
  from public, anon, authenticated;

-- دورةُ الزمن: يُشغِّلُها العاملُ بلحظةٍ صريحة. كلُّ صفٍّ يُقفَلُ ويُعادُ فحصُه، و`skip locked`
-- يمنعُ عاملَين من معالجةِ الصفِّ نفسِه.
create or replace function run_provider_subscription_cycle(p_now timestamptz, p_limit integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_sub     provider_subscriptions;
  v_to      text;
  v_count   integer := 0;
  v_grace   interval;
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 1000 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  for v_sub in
    select * from provider_subscriptions s
     where (s.status in ('active', 'trialing') and s.current_period_end <= p_now)
        or (s.status = 'past_due')
     order by s.current_period_end nulls first, s.id
     limit p_limit
     for update skip locked
  loop
    v_grace := make_interval(hours => (v_sub.terms ->> 'grace_hours')::integer);
    v_to := null;
    if v_sub.status in ('active', 'trialing') and v_sub.cancel_at_period_end then
      v_to := 'cancelled';
    elsif v_sub.status = 'trialing' then
      v_to := 'pending_payment';
    elsif v_sub.status = 'active' then
      v_to := 'past_due';
    elsif v_sub.status = 'past_due' and v_sub.current_period_end is not null
          and v_sub.current_period_end + v_grace <= p_now then
      v_to := 'expired';
    end if;
    if v_to is not null then
      update provider_subscriptions
         set status = v_to,
             next_retry_at = case when v_to = 'past_due' then p_now else null end,
             payment_attempts = case when v_to = 'past_due' then 0 else payment_attempts end,
             updated_at = now()
       where id = v_sub.id;
      perform provider_subscription_log(v_sub.city_id, v_sub.id, v_sub.plan_id, 'cycle_' || v_to,
        v_sub.status, v_to, 'cycle', '{}'::jsonb);
      v_count := v_count + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'transitioned', v_count);
end;
$fn$;
revoke all on function run_provider_subscription_cycle(timestamptz, integer)
  from public, anon, authenticated;

-- (١٠) الامتيازُ والاستخدام ------------------------------------------------------------------
-- حيٌّ = `active`/`trialing` داخلَ دورتِه، أو `past_due` داخلَ الإمهال.
create or replace function provider_subscription_live(s provider_subscriptions, p_now timestamptz)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $fn$
  select case
    when s.status in ('active', 'trialing') then s.current_period_end > p_now
    when s.status = 'past_due' then s.current_period_end is not null
      and s.current_period_end + make_interval(hours => (s.terms ->> 'grace_hours')::integer) > p_now
    else false
  end;
$fn$;
revoke all on function provider_subscription_live(provider_subscriptions, timestamptz)
  from public, anon, authenticated;

create or replace function consume_provider_usage(
  p_subscription_id uuid, p_metric text, p_quantity integer, p_now timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_sub   provider_subscriptions;
  v_limit jsonb;
  v_used  bigint;
begin
  if p_metric is null or p_metric !~ '^[a-z][a-z0-9_]{1,63}$'
     or p_quantity is null or p_quantity < 1 or p_now is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_sub from provider_subscriptions where id = p_subscription_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'SUBSCRIPTION_NOT_FOUND');
  end if;
  if not provider_subscription_live(v_sub, p_now) then
    return jsonb_build_object('ok', false, 'error', 'SUBSCRIPTION_NOT_LIVE');
  end if;
  if not (v_sub.terms -> 'usage_limits') ? p_metric then
    return jsonb_build_object('ok', false, 'error', 'METRIC_NOT_IN_PLAN');
  end if;
  v_limit := v_sub.terms -> 'usage_limits' -> p_metric;
  insert into provider_subscription_usage (subscription_id, city_id, metric, period_start, used)
  values (v_sub.id, v_sub.city_id, p_metric, v_sub.current_period_start, 0)
  on conflict (subscription_id, metric, period_start) do nothing;
  select used into v_used from provider_subscription_usage
   where subscription_id = v_sub.id and metric = p_metric
     and period_start = v_sub.current_period_start;
  -- دلالةُ CORE (docs/subscriptions.md): `null` ممنوحٌ بلا عدّاد، و`0` لا شيء.
  if jsonb_typeof(v_limit) = 'number' and v_used + p_quantity > (v_limit #>> '{}')::bigint then
    return jsonb_build_object('ok', false, 'error', 'USAGE_LIMIT_EXCEEDED', 'used', v_used);
  end if;
  update provider_subscription_usage set used = used + p_quantity, updated_at = now()
   where subscription_id = v_sub.id and metric = p_metric
     and period_start = v_sub.current_period_start
   returning used into v_used;
  return jsonb_build_object('ok', true, 'used', v_used, 'limit', v_limit);
end;
$fn$;
revoke all on function consume_provider_usage(uuid, text, integer, timestamptz)
  from public, anon, authenticated;

-- (١١) توافقُ اشتراكِ السائقِ القائم ---------------------------------------------------------
-- قراءةٌ فقط: اشتراكُ السائقِ القديمُ بالشكلِ العامّ، صفٌّ لكلِّ فئةٍ تغطّيها خطّتُه.
create or replace view provider_subscriptions_legacy_driver as
  select s.id as legacy_subscription_id,
         s.city_id,
         'driver:' || s.driver_id::text as provider_ref,
         t.provider_type,
         s.status::text as status,
         s.trial_ends_at,
         s.current_period_end,
         s.cancel_at_period_end
    from subscriptions s
    cross join lateral (
      select unnest(case s.plan::text
                      when 'transport' then array['transport_driver']
                      when 'delivery'  then array['delivery_courier']
                      when 'both'      then array['transport_driver', 'delivery_courier']
                    end) as provider_type
    ) t;
revoke all on table provider_subscriptions_legacy_driver from public, anon, authenticated;
comment on view provider_subscriptions_legacy_driver is
  'WR-91: اشتراكُ السائقِ القائمُ (subscriptions) بالشكلِ العامّ — قراءةٌ فقط، والأصلُ لا يُمسّ. KEEP / MOVE.';

-- هل يحقُّ لهذا المزوّدِ امتيازُ هذه الفئة؟ العامُّ أوّلًا، ثمّ السائقُ القديمُ بمنطقِ
-- `isSubscriptionLive` نفسِه (packages/domain/subscription/entity.ts): التجربةُ حتّى `trial_ends_at`،
-- والفعّالُ حتّى `current_period_end`. والقديمُ لا يحملُ امتيازاتٍ مسمّاةً فيُقبَلُ لـ`null` وحدَه.
create or replace function provider_subscription_entitled(
  p_city_id uuid, p_provider_ref text, p_provider_type text, p_entitlement text, p_now timestamptz
) returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select exists (
    select 1 from provider_subscriptions s
     where s.city_id = p_city_id and s.provider_ref = p_provider_ref
       and s.provider_type = p_provider_type
       and provider_subscription_live(s, p_now)
       and (p_entitlement is null or (s.terms -> 'entitlements' -> p_entitlement) = 'true'::jsonb)
  ) or (p_entitlement is null and exists (
    select 1 from provider_subscriptions_legacy_driver l
     where l.city_id = p_city_id and l.provider_ref = p_provider_ref
       and l.provider_type = p_provider_type
       and ((l.status = 'trialing' and l.trial_ends_at > p_now)
         or (l.status = 'active' and l.current_period_end > p_now))
  ));
$fn$;
revoke all on function provider_subscription_entitled(uuid, text, text, text, timestamptz)
  from public, anon, authenticated;
