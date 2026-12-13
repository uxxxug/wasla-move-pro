-- migration-phase: switch
-- ============================================================================
-- الغرض: WR-89 / WR-90 — ربطُ عروضِ سوقِ Move وحجوزاتِه بحساباتِ أصحابِها، وواجهةُ
--   دوالٍّ بهويّةِ الحسابِ تقرؤها بوّابةُ HTTP (`/v1/move/*`، ‏`docs/wasla-pro/21-move-api.md`).
--
-- ## لماذا جداولُ ربطٍ لا أعمدة
--   `service_offerings.provider_ref` و`booking_ratings.rater_ref` نصوصٌ معتمةٌ، وصفوفُ
--   `bookings` بلا صاحب. فلو قُدِّمت للشبكةِ كما هيَ لاستطاعَ أيُّ حاملِ جلسةٍ أن يتصرّفَ في
--   أيِّ حجز (P2 المفتوح). والربطُ يصنعُ بيانةً شخصيّةً، فيعيشُ وحدَه في جدولَين:
--     • `move_offering_providers` (عرض ← حسابُ مزوّدِه)
--     • `move_booking_customers`  (حجز ← حسابُ عميلِه)
--   فتبقى الصفوفُ الأساسيّةُ غيرَ شخصيّة: المرجعانِ ثابتانِ (`'linked'`، `'customer'`)،
--   والمحوُ يحذفُ صفَّي الربطِ فينقطعُ النسبُ ويبقى السجلُّ والتدقيقُ بلا إنسان.
--
-- ## الحاكم
--   • كلُّ دالّةٍ `move_*` تأخذُ `p_user_id` من جلسةٍ موقَّعة، والمدينةُ من `users.city_id`
--     (لا من العميل)، وحسابٌ ممحوٌّ أو محظورٌ أو مجهولٌ ⇒ `ACCOUNT_NOT_FOUND`.
--   • ليسَ طرفًا ⇒ `BOOKING_NOT_FOUND` / `OFFERING_NOT_FOUND` (لا كاشفَ للوجود).
--   • العميلُ يُلغي ويُعيدُ الجدولةَ ويُقيِّمُ وحدَه؛ المزوّدُ يقبلُ ويرفضُ ويُكمِلُ ويُلغي.
--     ولا يحجزُ مزوّدٌ عرضَه (`SELF_BOOKING`).
--   • القواعدُ كلُّها في الدوالِّ المُلتفَّةِ (التداخلُ، اللا-تكرار، النافذة، الانتقالات):
--     هذه الطبقةُ تتحقّقُ من الطرفِ ثمّ تفوّضُ، ولا تُكرِّرُ حكمًا.
--   • المحوُ: تُلغى الحجوزُ النشطةُ التي هوَ طرفٌ فيها، وتُؤرشَفُ عروضُه، ويُحذَفُ ربطُه.
--     والتصديرُ يحملُ قسمَين جديدَين `moveBookings` و`moveOfferings`.
--
-- ## التراجع (code-only ثمّ forward-fix)
--   إعادةُ `erase_my_account`/`export_my_data` من 20261203121100/20261208120000، ثمّ
--   `drop function move_*` و`drop table move_booking_customers, move_offering_providers`.
--   لا صفَّ أساسيٌّ يتغيّر بالتراجع؛ يزولُ الربطُ وحدَه.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/move-market/postgres-move-market-store.ts`.
-- ============================================================================

-- (١) جدولا الربط ---------------------------------------------------------------------
create table if not exists move_offering_providers (
  offering_id  uuid primary key references service_offerings(id) on delete cascade,
  city_id      uuid not null references cities(id),
  user_id      uuid not null references users(id),
  created_at   timestamptz not null default now(),
  -- قراءةُ «حجوزي/عروضي» والمحوُ بالحساب: قيدٌ فريدٌ أوّلُه `user_id` يحملُ فهرسَه
  -- مع الجدولِ الجديدِ نفسِه (لا `create index` منفصلٌ على جدول).
  constraint move_offering_providers_user_key unique (user_id, offering_id)
);
alter table move_offering_providers enable row level security;
revoke all on table move_offering_providers from public, anon, authenticated;
comment on table move_offering_providers is
  'WR-89: عرضٌ ← حسابُ مزوّدِه. البيانةُ الشخصيّةُ الوحيدةُ للعرض؛ تُحذَفُ بالمحو (erase). KEEP / MOVE.';

create table if not exists move_booking_customers (
  booking_id   uuid primary key references bookings(id) on delete cascade,
  city_id      uuid not null references cities(id),
  user_id      uuid not null references users(id),
  created_at   timestamptz not null default now(),
  -- قراءةُ «حجوزي/عروضي» والمحوُ بالحساب: قيدٌ فريدٌ أوّلُه `user_id` يحملُ فهرسَه
  -- مع الجدولِ الجديدِ نفسِه (لا `create index` منفصلٌ على جدول).
  constraint move_booking_customers_user_key unique (user_id, booking_id)
);
alter table move_booking_customers enable row level security;
revoke all on table move_booking_customers from public, anon, authenticated;
comment on table move_booking_customers is
  'WR-90: حجزٌ ← حسابُ عميلِه. البيانةُ الشخصيّةُ الوحيدةُ للحجز؛ تُحذَفُ بالمحو (erase). KEEP / MOVE.';

-- (٢) أدواتٌ داخليّة --------------------------------------------------------------------
-- الحسابُ الفاعل: موجودٌ وغيرُ ممحوٍّ وغيرُ محظور، وإلّا فلا صفّ.
create or replace function move_actor(p_user_id uuid)
returns users
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select u.* from users u
   where u.id = p_user_id and u.erased_at is null and not u.is_blocked;
$fn$;
revoke all on function move_actor(uuid) from public, anon, authenticated;

-- العرضُ كما يراه الناس: بلا `provider_ref` ولا `resource_ref` (مرجعانِ داخليّان).
create or replace function move_offering_view(o service_offerings)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', o.id,
    'kind_code', o.kind_code,
    'domain_code', k.domain_code,
    'label_ar', k.label_ar,
    'attributes', o.attributes,
    'status', o.status,
    'bookable', k.bookable and k.is_active,
    'created_at', o.created_at,
    'updated_at', o.updated_at
  )
  from service_kinds k where k.city_id = o.city_id and k.code = o.kind_code;
$fn$;
revoke all on function move_offering_view(service_offerings) from public, anon, authenticated;

-- الحجزُ كما يراه طرفاه: بلا مفتاحِ اللا-تكرارِ ولا `resource_ref`، ومعه دورُ القارئ.
create or replace function move_booking_view(b bookings, p_role text)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', b.id,
    'offering_id', b.offering_id,
    'rebooked_from', b.rebooked_from,
    'starts_at', b.starts_at,
    'ends_at', b.ends_at,
    'status', b.status,
    'created_at', b.created_at,
    'updated_at', b.updated_at,
    'completed_at', b.completed_at,
    'role', p_role
  );
$fn$;
revoke all on function move_booking_view(bookings, text) from public, anon, authenticated;

-- دورُ الحسابِ في الحجز: 'customer' أو 'provider' أو null (ليسَ طرفًا).
create or replace function move_booking_role(p_booking_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select case
    when exists (select 1 from move_booking_customers c
                  where c.booking_id = p_booking_id and c.user_id = p_user_id) then 'customer'
    when exists (select 1 from bookings b
                   join move_offering_providers p on p.offering_id = b.offering_id
                  where b.id = p_booking_id and p.user_id = p_user_id) then 'provider'
    else null
  end;
$fn$;
revoke all on function move_booking_role(uuid, uuid) from public, anon, authenticated;

-- التقييمُ كما يراه الطرفان: بلا `rater_ref`.
create or replace function move_rating_view(p_rating jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $fn$
  select case when p_rating is null or jsonb_typeof(p_rating) = 'null' then null
              else p_rating - 'rater_ref' - 'city_id' end;
$fn$;
revoke all on function move_rating_view(jsonb) from public, anon, authenticated;

-- (٣) القراءات --------------------------------------------------------------------------
create or replace function move_catalog(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user users;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  return jsonb_build_object(
    'ok', true,
    'domains', coalesce((
      select jsonb_agg(jsonb_build_object('code', d.code, 'label_ar', d.label_ar) order by d.code)
        from service_domains d where d.city_id = v_user.city_id), '[]'::jsonb),
    'kinds', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', k.code, 'domain_code', k.domain_code, 'label_ar', k.label_ar,
               'attribute_spec', k.attribute_spec, 'bookable', k.bookable)
             order by k.domain_code, k.code)
        from service_kinds k where k.city_id = v_user.city_id and k.is_active), '[]'::jsonb)
  );
end;
$fn$;
revoke all on function move_catalog(uuid) from public, anon, authenticated;

create or replace function move_explore(
  p_user_id uuid,
  p_domain_code text,
  p_kind_code text,
  p_after_id uuid,
  p_limit integer
) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_after_at timestamptz;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  -- مراجعةُ PR #61: الاستكشافُ عبرَ الشبكةِ يعرضُ العروضَ **المربوطةَ بمزوّدٍ** وحدَها — عرضٌ أُنشئَ
  -- بالدالّةِ الداخليّةِ بمرجعٍ معتمٍ لا صاحبَ له يقبلُ حجزَه أو يرفضُه، فحجزُه يبقى معلَّقًا.
  -- الترتيبُ والمؤشّرُ كـ`search_service_offerings` حرفًا، ولا `city_id` ولا `provider_ref` في العنصر.
  if p_limit is null or p_limit not between 1 and 100 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if p_after_id is not null then
    select o.created_at into v_after_at from service_offerings o
      join move_offering_providers p on p.offering_id = o.id
     where o.id = p_after_id and o.city_id = v_user.city_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'items', coalesce((
    select jsonb_agg(page.item order by page.created_at desc, page.id desc)
      from (
        select o.id, o.created_at,
               jsonb_build_object(
                 'id', o.id, 'kind_code', o.kind_code, 'domain_code', k.domain_code,
                 'label_ar', k.label_ar, 'attributes', o.attributes,
                 'bookable', k.bookable, 'created_at', o.created_at) as item
          from service_offerings o
          join move_offering_providers p on p.offering_id = o.id
          join service_kinds k on k.city_id = o.city_id and k.code = o.kind_code
         where o.city_id = v_user.city_id
           and o.status = 'published'
           and k.is_active
           and (p_domain_code is null or k.domain_code = p_domain_code)
           and (p_kind_code is null or o.kind_code = p_kind_code)
           and (p_after_id is null or (o.created_at, o.id) < (v_after_at, p_after_id))
         order by o.created_at desc, o.id desc
         limit p_limit) page), '[]'::jsonb));
end;
$fn$;
revoke all on function move_explore(uuid, text, text, uuid, integer) from public, anon, authenticated;

-- تفصيلُ عرض: المنشورُ لأهلِ مدينتِه، وغيرُ المنشورِ لمزوّدِه وحدَه. ومعه نوافذُ التوفّرِ
-- القادمةُ والفتراتُ المشغولةُ (وقتٌ فقط — لا مَن حجزَها).
create or replace function move_find_offering(p_user_id uuid, p_offering_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_offering service_offerings;
  v_mine     boolean;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  select * into v_offering from service_offerings
   where id = p_offering_id and city_id = v_user.city_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  -- مراجعةُ PR #61: عرضٌ بلا مزوّدٍ مربوطٍ لا يُرى عبرَ الشبكة (لا أحدَ يقبلُ حجزَه).
  if not exists (select 1 from move_offering_providers p where p.offering_id = v_offering.id) then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  v_mine := exists (select 1 from move_offering_providers p
                     where p.offering_id = v_offering.id and p.user_id = v_user.id);
  if v_offering.status <> 'published' and not v_mine then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  return jsonb_build_object(
    'ok', true,
    'offering', move_offering_view(v_offering) || jsonb_build_object('mine', v_mine),
    'availability', coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', w.starts_at, 'ends_at', w.ends_at)
                       order by w.starts_at)
        from (select * from booking_availability_windows w
               where w.city_id = v_offering.city_id and w.resource_ref = v_offering.resource_ref
                 and w.ends_at > now()
               order by w.starts_at limit 100) w), '[]'::jsonb),
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', b.starts_at, 'ends_at', b.ends_at)
                       order by b.starts_at)
        from (select * from bookings b
               where b.city_id = v_offering.city_id and b.resource_ref = v_offering.resource_ref
                 and b.status in ('requested', 'confirmed') and b.ends_at > now()
               order by b.starts_at limit 100) b), '[]'::jsonb)
  );
end;
$fn$;
revoke all on function move_find_offering(uuid, uuid) from public, anon, authenticated;

create or replace function move_find_booking(p_user_id uuid, p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_role     text;
  v_booking  bookings;
  v_offering service_offerings;
  v_rating   jsonb;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  v_role := move_booking_role(p_booking_id, v_user.id);
  if v_role is null then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;
  select * into v_booking from bookings where id = p_booking_id;
  select * into v_offering from service_offerings where id = v_booking.offering_id;
  v_rating := find_booking_rating(p_booking_id) -> 'rating';
  return jsonb_build_object(
    'ok', true,
    'booking', move_booking_view(v_booking, v_role),
    'offering', case when v_offering.id is null then null else move_offering_view(v_offering) end,
    'rating', move_rating_view(v_rating)
  );
end;
$fn$;
revoke all on function move_find_booking(uuid, uuid) from public, anon, authenticated;

create or replace function move_overview(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user users;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  return jsonb_build_object(
    'ok', true,
    'offerings', coalesce((
      select jsonb_agg(move_offering_view(o) order by o.created_at desc, o.id desc)
        from (select o.* from service_offerings o
                join move_offering_providers p on p.offering_id = o.id
               where p.user_id = v_user.id
               order by o.created_at desc, o.id desc limit 100) o), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(move_booking_view(b, 'customer') order by b.starts_at desc, b.id desc)
        from (select b.* from bookings b
                join move_booking_customers c on c.booking_id = b.id
               where c.user_id = v_user.id
               order by b.starts_at desc, b.id desc limit 100) b), '[]'::jsonb),
    'incoming', coalesce((
      select jsonb_agg(move_booking_view(b, 'provider') order by b.starts_at desc, b.id desc)
        from (select b.* from bookings b
                join move_offering_providers p on p.offering_id = b.offering_id
               where p.user_id = v_user.id
               order by b.starts_at desc, b.id desc limit 100) b), '[]'::jsonb)
  );
end;
$fn$;
revoke all on function move_overview(uuid) from public, anon, authenticated;

-- (٤) الأوامر ---------------------------------------------------------------------------
create or replace function move_create_offering(p_user_id uuid, p_kind_code text, p_attributes jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_result   jsonb;
  v_offering service_offerings;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  v_result := create_service_offering(v_user.city_id, 'linked', p_kind_code, p_attributes);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  select * into v_offering from service_offerings where id = (v_result #>> '{offering,id}')::uuid;
  insert into move_offering_providers (offering_id, city_id, user_id)
  values (v_offering.id, v_offering.city_id, v_user.id);
  return jsonb_build_object('ok', true, 'offering', move_offering_view(v_offering));
end;
$fn$;
revoke all on function move_create_offering(uuid, text, jsonb) from public, anon, authenticated;

create or replace function move_set_offering_status(p_user_id uuid, p_offering_id uuid, p_to text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_result   jsonb;
  v_offering service_offerings;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  if not exists (select 1 from move_offering_providers p
                  where p.offering_id = p_offering_id and p.user_id = v_user.id) then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  v_result := set_service_offering_status(p_offering_id, 'linked', p_to);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  select * into v_offering from service_offerings where id = p_offering_id;
  return jsonb_build_object('ok', true, 'changed', coalesce((v_result ->> 'changed')::boolean, true),
                            'offering', move_offering_view(v_offering));
end;
$fn$;
revoke all on function move_set_offering_status(uuid, uuid, text) from public, anon, authenticated;

create or replace function move_add_offering_availability(
  p_user_id uuid,
  p_offering_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user   users;
  v_result jsonb;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  if not exists (select 1 from move_offering_providers p
                  where p.offering_id = p_offering_id and p.user_id = v_user.id) then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  v_result := add_offering_availability(p_offering_id, 'linked', p_starts_at, p_ends_at);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  return jsonb_build_object('ok', true, 'window', jsonb_build_object(
    'starts_at', v_result #> '{window,starts_at}', 'ends_at', v_result #> '{window,ends_at}'));
end;
$fn$;
revoke all on function move_add_offering_availability(uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

create or replace function move_book_offering(
  p_user_id uuid,
  p_offering_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_idempotency_key text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_offering service_offerings;
  v_result   jsonb;
  v_booking  bookings;
  v_owner    uuid;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  -- عرضُ مدينةٍ أخرى لا يُرى فلا يُحجَز.
  select * into v_offering from service_offerings
   where id = p_offering_id and city_id = v_user.city_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  select p.user_id into v_owner from move_offering_providers p where p.offering_id = v_offering.id;
  -- مراجعةُ PR #61: عرضٌ بلا مزوّدٍ مربوطٍ كالمعدوم — حجزُه لا يقبلُه ولا يرفضُه أحد.
  if v_owner is null then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  if v_owner = v_user.id then
    return jsonb_build_object('ok', false, 'error', 'SELF_BOOKING');
  end if;
  -- غيرُ المنشورِ لا يُرى لغيرِ مزوّدِه (`move_find_offering`)، فلا يُجابُ حاجزُه بغيرِ جوابِ المعدوم.
  -- وتغيّرُ الحالةِ بينَ هذا السطرِ والقفلِ تحكمُه `book_offering` (`for share`) بـ OFFERING_NOT_BOOKABLE.
  if v_offering.status <> 'published' then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  v_result := book_offering(p_offering_id, p_starts_at, p_ends_at, p_idempotency_key);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  select * into v_booking from bookings where id = (v_result #>> '{booking,id}')::uuid;
  if (v_result ->> 'created')::boolean then
    insert into move_booking_customers (booking_id, city_id, user_id)
    values (v_booking.id, v_booking.city_id, v_user.id);
  elsif not exists (select 1 from move_booking_customers c
                     where c.booking_id = v_booking.id and c.user_id = v_user.id) then
    -- المفتاحُ نفسُه لحجزِ حسابٍ آخر: ليسَ إعادةَ طلبٍ مطابقة، ولا يُكشَفُ الحجز.
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end if;
  return jsonb_build_object('ok', true, 'created', (v_result ->> 'created')::boolean,
                            'booking', move_booking_view(v_booking, 'customer'));
end;
$fn$;
revoke all on function move_book_offering(uuid, uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;

create or replace function move_reschedule_booking(
  p_user_id uuid,
  p_booking_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_idempotency_key text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user    users;
  v_result  jsonb;
  v_new     bookings;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  if not exists (select 1 from move_booking_customers c
                  where c.booking_id = p_booking_id and c.user_id = v_user.id) then
    -- المزوّدُ لا يُعيدُ جدولةَ حجزِ عميلِه، وغيرُ الطرفِ لا يرى الحجز.
    return jsonb_build_object('ok', false, 'error',
      case when move_booking_role(p_booking_id, v_user.id) = 'provider'
           then 'NOT_ALLOWED' else 'BOOKING_NOT_FOUND' end);
  end if;
  v_result := reschedule_booking(p_booking_id, p_starts_at, p_ends_at, p_idempotency_key);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  select * into v_new from bookings where id = (v_result #>> '{booking,id}')::uuid;
  if (v_result ->> 'created')::boolean then
    insert into move_booking_customers (booking_id, city_id, user_id)
    values (v_new.id, v_new.city_id, v_user.id);
  elsif not exists (select 1 from move_booking_customers c
                     where c.booking_id = v_new.id and c.user_id = v_user.id) then
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end if;
  return jsonb_build_object(
    'ok', true, 'created', (v_result ->> 'created')::boolean,
    'booking', move_booking_view(v_new, 'customer'),
    'previous', move_booking_view((select b from bookings b where b.id = p_booking_id), 'customer'));
end;
$fn$;
revoke all on function move_reschedule_booking(uuid, uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;

create or replace function move_transition_booking(p_user_id uuid, p_booking_id uuid, p_to text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user    users;
  v_role    text;
  v_result  jsonb;
  v_booking bookings;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  v_role := move_booking_role(p_booking_id, v_user.id);
  if v_role is null then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;
  if p_to is null or p_to not in ('confirmed', 'rejected', 'cancelled', 'completed') then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;
  -- العميلُ يُلغي وحدَه؛ القبولُ والرفضُ والإكمالُ للمزوّد.
  if v_role = 'customer' and p_to <> 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED');
  end if;
  -- مراجعةُ PR #61 (قرارُ المالكِ §4.2: التقييمُ بعدَ معاملةٍ مكتملةٍ موثَّقة): لا يُختَمُ إكمالُ حجزٍ
  -- لم يبدأْ وقتُه بعد — وإلّا فتحَ المزوّدُ نافذةَ التقييمِ لخدمةٍ لم تقع. القفلُ قبلَ الفحص.
  if p_to = 'completed' then
    select * into v_booking from bookings where id = p_booking_id for update;
    if v_booking.status = 'confirmed' and now() < v_booking.starts_at then
      return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_STARTED');
    end if;
  end if;
  v_result := transition_booking(p_booking_id, p_to);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  select * into v_booking from bookings where id = p_booking_id;
  return jsonb_build_object('ok', true, 'changed', (v_result ->> 'changed')::boolean,
                            'booking', move_booking_view(v_booking, v_role));
end;
$fn$;
revoke all on function move_transition_booking(uuid, uuid, text) from public, anon, authenticated;

create or replace function move_rate_booking(p_user_id uuid, p_booking_id uuid, p_score integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user   users;
  v_role   text;
  v_result jsonb;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  v_role := move_booking_role(p_booking_id, v_user.id);
  if v_role is null then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;
  if v_role <> 'customer' then
    return jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED');
  end if;
  v_result := rate_booking(p_booking_id, 'customer', p_score);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;
  return jsonb_build_object('ok', true,
    'created', (v_result ->> 'created')::boolean, 'changed', (v_result ->> 'changed')::boolean,
    'rating', move_rating_view(v_result -> 'rating'));
end;
$fn$;
revoke all on function move_rate_booking(uuid, uuid, integer) from public, anon, authenticated;

-- (٥) المحوُ والتصدير ------------------------------------------------------------------
-- منسوخانِ حرفًا من آخرِ تعريفٍ لهما (المحوُ 20261203121100، والتصديرُ 20261208120000)
-- والإضافةُ وحدَها مُعلَّمةٌ بـ WR-89/WR-90.
create or replace function erase_my_account(p_telegram_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
declare
  v_user            users;
  v_rider_id        uuid;
  v_driver_id       uuid;
  v_active          integer;
  v_places          integer;
  v_notifications   integer;
  v_tokens          integer;
  v_orders          integer;
  v_broadcasts      integer;
  v_consents        integer;
  v_ratings         integer;
  v_bar_rows        integer;
  v_tickets         integer;
  v_incidents       integer;
  v_audit           integer;
  v_media_pending   integer;
  v_sentinel        bigint;
  v_ref_visits      integer;
  v_ref_marketer    integer;
  v_ref_attrib      integer;
  v_ref_ledger      integer;
  v_ref_payouts     integer;
  v_receipt         jsonb;
  v_wasla_ids       integer;
  v_net_rel         integer;
  v_net_circles     integer;
  v_net_endorse     integer;
  v_net_log         integer;
  v_mob_routines    integer;
  v_mob_dependents  integer;
  v_move_cust       integer;
  v_move_prov       integer;
  v_move_cancelled  integer;
  v_move_archived   integer;
  -- ما يخصُّ السائقَ وحدَه
  v_docs            integer;
  v_avail           integer;
  v_memberships     integer;
  v_caps            integer;
  v_loc             integer;
  v_tracking        integer;
  v_outbox          integer;
  v_notices         integer;
  v_offers          integer;
  v_claims          integer;
  v_attendance      integer;
  v_ledger          integer;
  v_payments        integer;
  v_invoices        integer;
  v_refunds         integer;
  v_wallet_rows     integer;
  v_wallets         integer;
  v_subs            integer;
  v_balance         jsonb;
  v_balance_minor   bigint;
begin
  if p_telegram_id is null then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_ACTOR');
  end if;

  -- القفلُ **قبلَ** كلِّ قراءةٍ تُبنى عليها كتابةٌ: طلبٌ يُنشأُ بينَ الفحصِ
  -- والتجهيلِ يجعلُ الفحصَ كذباً، والقفلُ على صفِّ المستخدمِ هوَ ما يُسلسِلُ
  -- إنشاءَ الطلبِ معَ الحذفِ (مسارُ الطلبِ يقرأُ صفَّ صاحبِه).
  select * into v_user from users where telegram_id = p_telegram_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'USER_NOT_FOUND');
  end if;

  if v_user.erased_at is not null then
    -- إعادةٌ لا خطأٌ: الطلبُ الثانيَ يجدُ الحالَ المطلوبَ قائماً.
    return jsonb_build_object(
      'ok', true, 'reason', 'ALREADY_ERASED', 'erased_at', v_user.erased_at,
      'user_id', v_user.id
    );
  end if;

  -- حسابُ العملِ يُنهيه مَن أنشأَه لا صاحبُه: المشرفُ والدعمُ خارجَ هذا البابِ
  -- (`F12-10`). والرمزُ **مُسمّىً بما يعنيه** لا `NOT_A_RIDER`: الأخيرُ كانَ
  -- يقولُ للسائقِ «لستَ راكباً» وهوَ جوابٌ لا يُفيدُه شيئاً.
  if v_user.role not in ('rider', 'driver') then
    return jsonb_build_object(
      'ok', false, 'reason', 'ROLE_NOT_SELF_ERASABLE', 'role', v_user.role
    );
  end if;

  -- WR-39: عدُّ ما بقيَ لصاحبِ الحسابِ من ملفّاتِ محادثةٍ (حجزٌ أو جاهزٌ) **قبلَ
  -- أيِّ حذفٍ**: يُقيَّدُ في الإيصالِ بوصفِهِ طابورَ المحوِ الفوريِّ الذي يلتقطُهُ
  -- العاملُ بعدَ إتمامِ المعاملةِ — لا بوصفِهِ محوًا وقعَ. والإيصالُ لا يدَّعي
  -- أبدًا حذفَ الوسائطِ ما لم يُحذَفِ الملفُّ من المخزنِ فعلًا.
  select count(*) into v_media_pending
    from order_chat_attachments
   where uploader_user_id = v_user.id
     and status in ('pending', 'ready');

  v_sentinel := -nextval('erased_account_telegram_seq');

  if v_user.role = 'rider' then
    select r.id into v_rider_id from riders r where r.user_id = v_user.id;

    if v_rider_id is not null then
      select count(*) into v_active
        from orders o
       where o.rider_id = v_rider_id
         and o.status in ('scheduled', 'searching', 'matched', 'in_progress');
      if v_active > 0 then
        return jsonb_build_object('ok', false, 'reason', 'ACTIVE_ORDER', 'active_orders', v_active);
      end if;
    end if;

    -- ── ما يُمحى صفّاً: مِلكُه وحدَه ───────────────────────────────────────
    with gone as (delete from saved_places where user_id = v_user.id returning 1)
      select count(*) into v_places from gone;

    -- WR-04: ما كتبَه في محادثاتِ الطلباتِ ومواضعُ قراءتِه — مِلكُه وحدَه.
    delete from order_message_reads where user_id = v_user.id;
    delete from order_messages where sender_user_id = v_user.id;
    -- WR-52: سجلُّ مكالماتِه الصوتيّة (حالةٌ وتوقيتاتٌ بلا صوت) — طرفاً متّصلاً أو متلقّياً.
    delete from order_calls where caller_user_id = v_user.id or callee_user_id = v_user.id;
    -- `WR-55`: المحادثةُ المباشرةُ ومكالماتُها وعلاقاتُها تُمحى كلُّها (الرسائلُ تتبعُ العلاقة).
    delete from direct_calls where caller_user_id = v_user.id or callee_user_id = v_user.id;
    delete from direct_messages where sender_user_id = v_user.id;
    delete from direct_threads where rider_user_id = v_user.id or driver_user_id = v_user.id;

    with gone as (delete from user_notifications where user_id = v_user.id returning 1)
      select count(*) into v_notifications from gone;

    -- SEC-19 بندُ ٣: المِلكيّةُ بـ`users.id` الثابتِ لا بـ`telegram_id` الذي
    -- يَزولُ بالتجهيلِ. والعمودُ القديمُ (`created_by bigint`) مسلكٌ تراثيٌّ
    -- للصفوفِ التي لم تُعَيَّن بعدُ.
    with gone as (delete from trip_tracking_tokens
      where created_by_user_id = v_user.id
         or (created_by_user_id is null and created_by = p_telegram_id)
      returning 1)
      select count(*) into v_tokens from gone;

    -- ── ما يُجهَّلُ: يبقى الصفُّ ويُمحى ما يُعرَفُ به إنسانٌ ───────────────
    if v_rider_id is not null then
      with hushed as (
        update orders
           set notes = null, pickup_label = null, dropoff_label = null
         where rider_id = v_rider_id
           and (notes is not null or pickup_label is not null or dropoff_label is not null)
        returning 1
      ) select count(*) into v_orders from hushed;
    else
      v_orders := 0;
    end if;

    with hushed as (
      update broadcast_recipients
         set chat_id = v_sentinel, claim_token = null
       where user_id = v_user.id
      returning 1
    ) select count(*) into v_broadcasts from hushed;

    if v_rider_id is not null then
      update riders set rating_average = null, rating_count = 0 where id = v_rider_id;
    end if;

    -- ── منظومةُ الإحالةِ (WR-45): ما يُجهَّلُ وما يبقى بأساسٍ ──────────────
    with hushed as (
      update referral_visits
         set telegram_id = null, visitor_hash = null, campaign_key = null
       where telegram_id = p_telegram_id
       returning 1
    ) select count(*) into v_ref_visits from hushed;

    select count(*) into v_ref_attrib from referral_attributions where user_id = v_user.id;

    -- ── ما بقيَ بأساسٍ: يُعَدُّ ليُقالَ في الإيصالِ، ولا يُمَسُّ ─────────────
    select count(*) into v_consents  from user_consents   where user_id = v_user.id;
    select count(*) into v_ratings   from ratings         where rater_user_id = v_user.id or ratee_user_id = v_user.id;
    select count(*) into v_tickets   from support_tickets where v_rider_id is not null and rider_id = v_rider_id;
    select count(*) into v_incidents from safety_incidents where reporter_user_id = v_user.id;
    select count(*) into v_audit     from audit_log       where actor_user_id = v_user.id;

    v_receipt := jsonb_build_object(
      'erased', jsonb_build_object(
        'savedPlaces', v_places,
        'notificationsReceived', v_notifications,
        'tripTrackingTokens', v_tokens
      ),
      'anonymized', jsonb_build_object(
        'profile', 1,
        'riderProfile', case when v_rider_id is null then 0 else 1 end,
        'orders', v_orders,
        'broadcastsReceived', v_broadcasts,
        'referralVisits', v_ref_visits
      ),
      'retained', jsonb_build_array(
        jsonb_build_object('section', 'consents',        'rows', v_consents,  'basis', 'CONSENT_IS_COMPLIANCE_EVIDENCE'),
        jsonb_build_object('section', 'ratings',         'rows', v_ratings,   'basis', 'RATING_IS_TESTIMONY_FOR_THE_OTHER_PARTY'),
        jsonb_build_object('section', 'supportTickets',  'rows', v_tickets,   'basis', 'SUPPORT_RECORD_MAY_BE_DISPUTED'),
        jsonb_build_object('section', 'safetyIncidents', 'rows', v_incidents, 'basis', 'SAFETY_REPORT_MAY_BE_DISPUTED'),
        jsonb_build_object('section', 'auditTrail',      'rows', v_audit,     'basis', 'AUDIT_TRAIL_PROVES_THIS_ERASURE'),
        jsonb_build_object('section', 'referralAttribution', 'rows', v_ref_attrib, 'basis', 'REFERRAL_IS_COMMISSION_PROVENANCE')
      )
    );
  else
    -- ═══ دورُ السائقِ ═══════════════════════════════════════════════════════
    select d.id into v_driver_id from drivers d where d.user_id = v_user.id;

    if v_driver_id is not null then
      -- `searching` لا سائقَ لها؛ فالجاريةُ للسائقِ ما أُسنِدَ إليه فعلاً.
      select count(*) into v_active
        from orders o
       where o.assigned_driver_id = v_driver_id
         and o.status in ('matched', 'in_progress');
      if v_active > 0 then
        return jsonb_build_object('ok', false, 'reason', 'ACTIVE_ORDER', 'active_orders', v_active);
      end if;

      -- **الرصيدُ يُقرأُ من مصدرِ حقيقتِه لا يُحسَبُ ههنا ثانيةً**: حسابُ
      -- الرصيدِ مِلكُ `subscription_wallet_balance`، ونسخُ جمعِه في هذه
      -- الدالّةِ يجعلُ للرصيدِ حسابَينِ يفترقانِ يوماً (القاعدة 0.6).
      v_balance := subscription_wallet_balance(v_driver_id);
      if coalesce((v_balance->>'ok')::boolean, false) then
        v_balance_minor := coalesce((v_balance->>'balance_minor')::bigint, 0);
        if v_balance_minor <> 0 then
          return jsonb_build_object(
            'ok', false,
            'reason', 'WALLET_HAS_BALANCE',
            'wallet_balance_minor', v_balance_minor,
            'currency', v_balance->>'currency'
          );
        end if;
      end if;
    end if;

    -- ── ما يُمحى صفّاً ─────────────────────────────────────────────────────
    with gone as (delete from user_notifications where user_id = v_user.id returning 1)
      select count(*) into v_notifications from gone;

    with gone as (delete from saved_places where user_id = v_user.id returning 1)
      select count(*) into v_places from gone;

    -- WR-04: ما كتبَه في محادثاتِ الطلباتِ ومواضعُ قراءتِه — مِلكُه وحدَه.
    delete from order_message_reads where user_id = v_user.id;
    delete from order_messages where sender_user_id = v_user.id;
    -- WR-52: سجلُّ مكالماتِه الصوتيّة (حالةٌ وتوقيتاتٌ بلا صوت) — طرفاً متّصلاً أو متلقّياً.
    delete from order_calls where caller_user_id = v_user.id or callee_user_id = v_user.id;
    -- `WR-55`: المحادثةُ المباشرةُ ومكالماتُها وعلاقاتُها تُمحى كلُّها (الرسائلُ تتبعُ العلاقة).
    delete from direct_calls where caller_user_id = v_user.id or callee_user_id = v_user.id;
    delete from direct_messages where sender_user_id = v_user.id;
    delete from direct_threads where rider_user_id = v_user.id or driver_user_id = v_user.id;

    -- SEC-19 بندُ ٣: المِلكيّةُ بـ`users.id` الثابتِ — نفسُ المنطقِ في
    -- مسارِ الراكبِ أعلاه.
    with gone as (delete from trip_tracking_tokens
      where created_by_user_id = v_user.id
         or (created_by_user_id is null and created_by = p_telegram_id)
      returning 1)
      select count(*) into v_tokens from gone;

    if v_driver_id is not null then
      with gone as (delete from driver_documents where driver_id = v_driver_id returning 1)
        select count(*) into v_docs from gone;

      with gone as (delete from driver_availability where driver_id = v_driver_id returning 1)
        select count(*) into v_avail from gone;

      with gone as (delete from group_memberships where driver_id = v_driver_id returning 1)
        select count(*) into v_memberships from gone;

      with gone as (delete from driver_capabilities where driver_id = v_driver_id returning 1)
        select count(*) into v_caps from gone;

      with gone as (delete from driver_location_history where driver_id = v_driver_id returning 1)
        select count(*) into v_loc from gone;

      with gone as (delete from tracking_sessions where driver_id = v_driver_id returning 1)
        select count(*) into v_tracking from gone;
    else
      v_docs := 0; v_avail := 0; v_caps := 0; v_loc := 0; v_tracking := 0; v_memberships := 0;
    end if;

    -- ── ما يُجهَّلُ في مكانِه ───────────────────────────────────────────────
    with hushed as (
      update broadcast_recipients
         set chat_id = v_sentinel, claim_token = null
       where user_id = v_user.id
      returning 1
    ) select count(*) into v_broadcasts from hushed;

    -- صندوقُ الصادرِ يحملُ **مقصداً**: `chat_id` هوَ عينُ ما يُوصِلُ إلى
    -- إنسانٍ. ولا يُصفَّرُ (`chat_id <> 0` قيدٌ) بل يُبدَلُ بالحاجزِ السالبِ
    -- نفسِه، ويُمحى معرّفُ الرسالةِ المُوصَلةِ وآخرُ عطبٍ.
    if v_driver_id is not null then
      with hushed as (
        update notification_outbox
           set chat_id = v_sentinel,
               delivered_message_id = null,
               last_error = null
         where driver_id = v_driver_id or recipient_user_id = v_user.id
        returning 1
      ) select count(*) into v_outbox from hushed;

      with hushed as (
        update subscription_notices
           set chat_id = v_sentinel, message_id = null
         where driver_id = v_driver_id
        returning 1
      ) select count(*) into v_notices from hushed;

      -- صفُّ السياقةِ يبقى **لأنَّ المالَ مُعلَّقٌ به**: الفواتيرُ والمحفظةُ
      -- والحضورُ كلُّها تُشيرُ إليه، ومحوُه يمحوها معَه بالسلسلةِ. فيُجهَّلُ:
      -- لوحةٌ ورقمُ هويّةٍ وصورةٌ وشعارٌ وباركودٌ وموضعٌ ومنطقةٌ مُفضَّلةٌ.
      update drivers
         set plate_number              = null,
             national_id               = null,
             vehicle_photo_file_id     = null,
             logo_object_path          = null,
             barcode_object_path       = null,
             preferred_area_label      = null,
             preferred_area_location   = null,
             last_location             = null,
             last_location_at          = null,
             last_location_accuracy_m  = null,
             last_location_quality     = null,
             last_location_recorded_at = null,
             rating_average            = null,
             rating_count              = 0
       where id = v_driver_id;
    else
      with hushed as (
        update notification_outbox
           set chat_id = v_sentinel,
               delivered_message_id = null,
               last_error = null
         where recipient_user_id = v_user.id
        returning 1
      ) select count(*) into v_outbox from hushed;
      v_notices := 0;
    end if;

    -- ── منظومةُ الإحالةِ (WR-45) ────────────────────────────────────────────
    -- زياراتُهُ: تُجهَّلُ — الحدثُ التحليليُّ يبقى والمعرّفُ يُمحى.
    with hushed as (
      update referral_visits
         set telegram_id = null, visitor_hash = null, campaign_key = null
       where telegram_id = p_telegram_id
       returning 1
    ) select count(*) into v_ref_visits from hushed;

    select count(*) into v_ref_attrib from referral_attributions where user_id = v_user.id;

    -- سجلُّ المسوّقِ (السائقِ الشريكِ): الصفُّ يبقى **لأنَّ الدفترَ restrict**،
    -- ويُمحى ما يُعرَفُ به إنسانٌ: الهويةُ والتلغرامُ والاسمُ والبريدُ والهاتفُ.
    if v_driver_id is not null then
      with hushed as (
        update referral_marketers
           set telegram_id       = v_sentinel,
               telegram_username = null,
               full_name         = '—',
               email             = null,
               phone             = null
         where driver_id = v_driver_id
         returning 1
      ) select count(*) into v_ref_marketer from hushed;

      select count(*) into v_ref_ledger from commission_ledger cl
        where cl.marketer_id in (select id from referral_marketers where driver_id = v_driver_id);
      select count(*) into v_ref_payouts from commission_payouts cp
        where cp.marketer_id in (select id from referral_marketers where driver_id = v_driver_id);
    else
      v_ref_marketer := 0; v_ref_ledger := 0; v_ref_payouts := 0;
    end if;

    -- ── ما بقيَ بأساسٍ: يُعَدُّ ولا يُمَسُّ ─────────────────────────────────
    select count(*) into v_consents   from user_consents    where user_id = v_user.id;
    select count(*) into v_ratings    from ratings          where rater_user_id = v_user.id or ratee_user_id = v_user.id;
    select count(*) into v_tickets    from support_tickets  where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_incidents  from safety_incidents where reporter_user_id = v_user.id;
    select count(*) into v_audit      from audit_log        where actor_user_id = v_user.id;

    select count(*) into v_attendance from attendance_log              where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_ledger     from ledger_entries              where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_payments   from payment_transactions        where v_driver_id is not null and payer_driver_id = v_driver_id;
    select count(*) into v_invoices   from subscription_invoices       where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_refunds    from subscription_refunds        where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_wallet_rows from subscription_wallet_entries where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_wallets    from subscription_wallets        where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_subs       from subscriptions               where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_offers     from order_offers                where v_driver_id is not null and driver_id = v_driver_id;
    select count(*) into v_claims     from unsubscribed_claims         where v_driver_id is not null and driver_id = v_driver_id;

    v_receipt := jsonb_build_object(
      'erased', jsonb_build_object(
        'driverDocuments', v_docs,
        'driverAvailability', v_avail,
        'groupMemberships', v_memberships,
        'driverCapabilities', v_caps,
        'driverLocationHistory', v_loc,
        'trackingSessions', v_tracking,
        'notificationsReceived', v_notifications,
        'savedPlaces', v_places,
        'tripTrackingTokens', v_tokens
      ),
      'anonymized', jsonb_build_object(
        'profile', 1,
        'driverProfile', case when v_driver_id is null then 0 else 1 end,
        'broadcastsReceived', v_broadcasts,
        'notificationOutbox', v_outbox,
        'subscriptionNotices', v_notices,
        'referralVisits', v_ref_visits,
        'referralMarketer', v_ref_marketer
      ),
      'retained', jsonb_build_array(
        jsonb_build_object('section', 'consents',                 'rows', v_consents,    'basis', 'CONSENT_IS_COMPLIANCE_EVIDENCE'),
        jsonb_build_object('section', 'ratings',                  'rows', v_ratings,     'basis', 'RATING_IS_TESTIMONY_FOR_THE_OTHER_PARTY'),
        jsonb_build_object('section', 'supportTickets',           'rows', v_tickets,     'basis', 'SUPPORT_RECORD_MAY_BE_DISPUTED'),
        jsonb_build_object('section', 'safetyIncidents',          'rows', v_incidents,   'basis', 'SAFETY_REPORT_MAY_BE_DISPUTED'),
        jsonb_build_object('section', 'auditTrail',               'rows', v_audit,       'basis', 'AUDIT_TRAIL_PROVES_THIS_ERASURE'),
        jsonb_build_object('section', 'driverAttendance',         'rows', v_attendance,  'basis', 'ATTENDANCE_PROVES_DRIVER_ENTITLEMENT'),
        jsonb_build_object('section', 'ledgerEntries',            'rows', v_ledger,      'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'paymentTransactions',      'rows', v_payments,    'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'subscriptionInvoices',     'rows', v_invoices,    'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'subscriptionRefunds',      'rows', v_refunds,     'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'subscriptionWalletEntries','rows', v_wallet_rows, 'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'subscriptionWallets',      'rows', v_wallets,     'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'subscriptions',            'rows', v_subs,        'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'orderOffers',              'rows', v_offers,      'basis', 'DISPATCH_DECISION_IS_EVIDENCE_FOR_THE_OTHER_PARTY'),
        jsonb_build_object('section', 'unsubscribedClaims',       'rows', v_claims,      'basis', 'DISPATCH_DECISION_IS_EVIDENCE_FOR_THE_OTHER_PARTY'),
        jsonb_build_object('section', 'referralAttribution',    'rows', v_ref_attrib,  'basis', 'REFERRAL_IS_COMMISSION_PROVENANCE'),
        jsonb_build_object('section', 'referralCommissions',     'rows', v_ref_ledger,  'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE'),
        jsonb_build_object('section', 'referralPayouts',         'rows', v_ref_payouts,  'basis', 'MONEY_RECORD_IS_ACCOUNTING_EVIDENCE')
      )
    );
  end if;

  -- WR-60 (ADR 0322): معرّفُ وصلةَ العامُّ ورقمُ إصدارِ QR يُمحيانِ للدورَينِ — فيبطلُ كلُّ
  -- رمزِ QR مطبوعٍ أو مُلتقَطٍ فورًا (لا صفَّ يُحسَمُ عليه الإصدار). المُشغِّلُ على `users`
  -- `after insert` وحدَه، فالتجهيلُ أدناه لا يُعيدُ إصدارَه.
  with gone as (delete from wasla_identities where user_id = v_user.id returning 1)
    select count(*) into v_wasla_ids from gone;
  v_receipt := jsonb_set(v_receipt, '{erased,waslaIdentity}', to_jsonb(v_wasla_ids));

  -- WR-66 (ADR 0328): رحلاتُ الدائرةِ تُمحى للدورَين قبلَ الشبكةِ (فلا يُطلِقُ محوُ العضويّاتِ
  -- مشغِّلَ الإنهاءِ على ما سيُحذَفُ): توابعُه المُدارون، وجداولُه مالكًا أو سائقًا بأيّامِها وركّابِها
  -- ومشاهديها بالتتابع، ومقاعدُه ومشاهداتُه في جداولِ غيرِه.
  with gone as (delete from managed_dependents where guardian_user_id = v_user.id returning 1)
    select count(*) into v_mob_dependents from gone;
  delete from mobility_routine_days
   where routine_id in (
     select id from mobility_routines where owner_user_id = v_user.id or driver_user_id = v_user.id
   );
  delete from mobility_routine_passengers
   where routine_id in (
     select id from mobility_routines where owner_user_id = v_user.id or driver_user_id = v_user.id
   );
  delete from trip_status_viewers
   where routine_id in (
     select id from mobility_routines where owner_user_id = v_user.id or driver_user_id = v_user.id
   );
  with gone as (
    delete from mobility_routines
     where owner_user_id = v_user.id or driver_user_id = v_user.id
    returning 1
  ) select count(*) into v_mob_routines from gone;
  with gone as (delete from mobility_routine_passengers where passenger_user_id = v_user.id returning 1)
    select v_mob_routines + count(*) into v_mob_routines from gone;
  with gone as (delete from trip_status_viewers where viewer_user_id = v_user.id returning 1)
    select v_mob_routines + count(*) into v_mob_routines from gone;
  v_receipt := jsonb_set(v_receipt, '{erased,mobilityRoutines}', to_jsonb(v_mob_routines));
  v_receipt := jsonb_set(v_receipt, '{erased,managedDependents}', to_jsonb(v_mob_dependents));

  -- WR-89/WR-90: سوقُ Move للدورَين. الحجوزُ النشطةُ التي هوَ طرفٌ فيها (عميلًا أو مزوّدًا)
  -- تُلغى فلا يبقى طرفٌ آخرُ معلَّقًا على حسابٍ زال، وعروضُه تُؤرشَف (فلا تُستكشَفُ ولا تُحجَز)،
  -- ثمّ يُحذَفُ صفّا الربطِ فينقطعُ النسب. الحجزُ والعرضُ والتقييمُ يبقونَ بلا إنسان.
  with mine as (
    select c.booking_id as id from move_booking_customers c where c.user_id = v_user.id
    union
    select b.id from bookings b
      join move_offering_providers p on p.offering_id = b.offering_id
     where p.user_id = v_user.id
  ), closed as (
    update bookings b set status = 'cancelled', updated_at = now()
      from mine where b.id = mine.id and b.status in ('requested', 'confirmed')
    returning 1
  ) select count(*) into v_move_cancelled from closed;
  with archived as (
    update service_offerings o set status = 'archived', updated_at = now()
     where o.status <> 'archived'
       and o.id in (select p.offering_id from move_offering_providers p where p.user_id = v_user.id)
    returning 1
  ) select count(*) into v_move_archived from archived;
  with gone as (delete from move_booking_customers where user_id = v_user.id returning 1)
    select count(*) into v_move_cust from gone;
  with gone as (delete from move_offering_providers where user_id = v_user.id returning 1)
    select count(*) into v_move_prov from gone;
  v_receipt := jsonb_set(v_receipt, '{erased,moveBookings}', to_jsonb(v_move_cust));
  v_receipt := jsonb_set(v_receipt, '{erased,moveOfferings}', to_jsonb(v_move_prov));
  v_receipt := jsonb_set(v_receipt, '{anonymized,moveBookingsCancelled}', to_jsonb(v_move_cancelled));
  v_receipt := jsonb_set(v_receipt, '{anonymized,moveOfferingsArchived}', to_jsonb(v_move_archived));

  -- WR-64 (ADR 0326): الشبكةُ تُمحى للدورَين — علاقاتُه في الاتّجاهين، ودوائرُه التي يملكُها
  -- (وتتبعُها عضويّاتُ غيرِه فيها بالتتابع)، وعضويّاتُه ودعواتُه في دوائرِ غيرِه، وتزكياتُه
  -- في الاتّجاهين. وسجلُّ الموافقاتِ إلحاقيٌّ فيُجهَّلُ: يبقى الحدثُ ويزولُ مَن فعلَه ومَن وقعَ عليه.
  with gone as (
    delete from network_relationships
     where owner_user_id = v_user.id or counterpart_user_id = v_user.id
    returning 1
  ) select count(*) into v_net_rel from gone;
  with gone as (delete from circle_members where member_user_id = v_user.id returning 1)
    select count(*) into v_net_circles from gone;
  with gone as (delete from circles where owner_user_id = v_user.id returning 1)
    select v_net_circles + count(*) into v_net_circles from gone;
  with gone as (
    delete from network_endorsements
     where endorser_user_id = v_user.id or subject_user_id = v_user.id
    returning 1
  ) select count(*) into v_net_endorse from gone;
  update circle_members set invited_by_user_id = null where invited_by_user_id = v_user.id;
  with touched as (
    update circle_consent_log
       set actor_user_id   = case when actor_user_id = v_user.id then null else actor_user_id end,
           subject_user_id = case when subject_user_id = v_user.id then null else subject_user_id end
     where actor_user_id = v_user.id or subject_user_id = v_user.id
    returning 1
  ) select count(*) into v_net_log from touched;
  v_receipt := jsonb_set(v_receipt, '{erased,networkRelationships}', to_jsonb(v_net_rel));
  v_receipt := jsonb_set(v_receipt, '{erased,networkCircles}', to_jsonb(v_net_circles));
  v_receipt := jsonb_set(v_receipt, '{erased,networkEndorsements}', to_jsonb(v_net_endorse));
  v_receipt := jsonb_set(v_receipt, '{anonymized,networkConsentLog}', to_jsonb(v_net_log));

  -- ── تجهيلُ الجذرِ: به تنقطعُ نسبةُ كلِّ ما بقيَ إلى إنسانٍ ────────────────
  update users
     set telegram_id       = null,
         telegram_username = null,
         full_name         = null,
         phone             = null,
         is_blocked        = true,
         erased_at         = now()
   where id = v_user.id;

  -- **الأثرُ يُقرأُ بعدَ التجهيلِ لا قبلَه، ولا تكتبُه هذه الدالّةُ**: كتبَه
  -- المُشغِّلُ `users_mark_identity_before_erasure` في أثناءِ التحديثِ أعلاه.
  select count(*) into v_bar_rows
    from identity_marks im
   where im.telegram_hash = identity_hash(p_telegram_id::text);

  v_receipt := jsonb_set(
    v_receipt,
    '{retained}',
    (v_receipt->'retained') || jsonb_build_array(
      jsonb_build_object(
        'section', 'identityBar', 'rows', v_bar_rows, 'basis', 'BLOCK_AND_STANDING_SURVIVE_ERASURE'
      )
    )
  );

  -- WR-39 (قرارُ المالكِ 2026-11-03): المحوُ الفوريُّ للوسائطِ يمرُّ بالعاملِ
  -- لا بـSQL وحدَه — ومحوُ الصفِّ في SQL يُيتِّمُ الكائنَ في المخزنِ. فالإيصالُ
  -- يقولُها صريحةً: الوسائطُ **طابورٌ يُلتقطُ فورًا بعدَ هذه المعاملةِ**، وفشلُ
  -- العاملِ لا يُسقِطُها (المكنسةُ الدوريّةُ شبكةُ الأمانِ كلَّ 600 ثانيةٍ)، ولا
  -- يدَّعي الإيصالُ حذفَ ملفٍّ لم يُحذَف.
  v_receipt := jsonb_set(
    v_receipt,
    '{mediaPurge}',
    jsonb_build_object(
      'pendingAttachments', v_media_pending,
      'mode', 'worker-after-commit'
    )
  );

  -- الإيصالُ يُقيَّدُ في `audit_log`: صنفُه هناكَ «لا مدّةَ له» وهوَ عينُ ما
  -- يلزمُ إيصالَ حذفٍ. والفاعلُ صاحبُ الحسابِ نفسُه، ومفتاحُه `restrict` فلا
  -- يذهبُ الإيصالُ معَ الصفِّ.
  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (v_user.city_id, v_user.id, 'account.erased', 'user', v_user.id, v_receipt);

  -- WR-39: المعرّفُ الداخليُّ الثابتُ يُعادُ ليلتقطَهُ العاملُ في طبقةِ التطبيقِ
  -- فيمحوَ ملفّاتِ محادثةِ هذا الحسابِ فورًا بعدَ الإتمامِ — `telegram_id` قد
  -- زالَ بالتجهيلِ فلا يصلحُ مفتاحَ مطاردةٍ.
  return jsonb_build_object(
    'ok', true, 'reason', 'ERASED', 'erased_at', now(), 'user_id', v_user.id,
    'receipt', v_receipt
  );
end;
$fn$;

create or replace function export_my_data(p_telegram_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
declare
  v_user       users;
  v_rider      riders;
  v_driver     drivers;
  v_city_name  text;
begin
  if p_telegram_id is null then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_ACTOR');
  end if;

  select * into v_user from users where telegram_id = p_telegram_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'USER_NOT_FOUND');
  end if;

  if v_user.erased_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'ACCOUNT_ERASED');
  end if;

  select * into v_rider from riders where user_id = v_user.id;
  -- **يُقرأُ للدورَينِ**: قد يكونُ لصاحبِ الحسابِ صفُّ سياقةٍ وإن لم يكن دورُه
  -- `driver` (حسابٌ حُوِّلَ)، والحزمةُ تقولُ ما في القاعدةِ لا ما في الدورِ.
  select * into v_driver from drivers where user_id = v_user.id;
  select c.name_ar into v_city_name from cities c where c.id = v_user.city_id;

  return jsonb_build_object(
    'ok', true,
    'generated_at', now(),
    -- **الدورُ يُقرأُ من الصفِّ لا يُثبَّتُ نصّاً**: كانَ `'rider'` حرفاً، وحينَ
    -- صارَت الحزمةُ للسائقِ كذلكَ (`SD-12`) لَكانَ نصّاً كاذباً في حزمتِه.
    'subject', v_user.role,
    'sections', jsonb_build_object(

      -- profile ← users. لا `id` ولا `city_id`: معرّفاتٌ داخليّةٌ لا بيانةُ
      -- إنسانٍ، واسمُ المدينةِ هوَ ما يعني صاحبَها.
      'profile', jsonb_build_object(
        'telegram_id', v_user.telegram_id,
        'telegram_username', v_user.telegram_username,
        'full_name', v_user.full_name,
        'phone', v_user.phone,
        'language_code', v_user.language_code,
        'role', v_user.role,
        'city', v_city_name,
        'is_blocked', v_user.is_blocked,
        'created_at', v_user.created_at
      ),

      -- waslaIdentity (WR-60 · ADR 0322): المعرّفُ العامُّ وإصدارُ رمزِ QR وتاريخُ الإصدار.
      -- لا `user_id` ولا `city_id` ولا `core_identity_id`: معرّفاتٌ داخليّة.
      'waslaIdentity', coalesce((
        select jsonb_build_object(
          'wasla_code', wi.wasla_code,
          'qr_token_version', wi.qr_token_version,
          'qr_rotated_at', wi.qr_rotated_at,
          'created_at', wi.created_at
        )
        from wasla_identities wi where wi.user_id = v_user.id
      ), '{}'::jsonb),

      -- WR-64 (ADR 0326): الشبكة. الطرفُ الآخرُ يُذكَرُ بمعرّفِه العامِّ واسمِه الأوّلِ وحدَهما —
      -- لا `user_id`. وما فعلَه غيرُه به (حظرٌ أو تقييدٌ عليه) ليسَ بيانتَه فلا يُصدَّر.
      'networkRelationships', coalesce((
        select jsonb_agg(jsonb_build_object(
          'counterpart_wasla_code', wi2.wasla_code,
          'state', nr.state,
          'created_at', nr.created_at,
          'updated_at', nr.updated_at
        ) order by nr.created_at)
        from network_relationships nr
        left join wasla_identities wi2 on wi2.user_id = nr.counterpart_user_id
        where nr.owner_user_id = v_user.id
      ), '[]'::jsonb),

      'networkCircles', jsonb_build_object(
        'owned', coalesce((
          select jsonb_agg(jsonb_build_object(
            'name', c.name,
            'circle_type', c.circle_type,
            'members', (select count(*) from circle_members m where m.circle_id = c.id and m.status = 'active'),
            'created_at', c.created_at
          ) order by c.created_at)
          from circles c where c.owner_user_id = v_user.id
        ), '[]'::jsonb),
        'memberships', coalesce((
          select jsonb_agg(jsonb_build_object(
            'circle_name', c.name,
            'status', m.status,
            'note', m.note,
            'notification_policy', m.notification_policy,
            'invited_at', m.invited_at,
            'joined_at', m.joined_at
          ) order by m.invited_at)
          from circle_members m join circles c on c.id = m.circle_id
          where m.member_user_id = v_user.id and not m.hidden_from_member
        ), '[]'::jsonb)
      ),

      'networkEndorsements', jsonb_build_object(
        'given', coalesce((
          select jsonb_agg(jsonb_build_object(
            'subject_wasla_code', wi3.wasla_code,
            'consented_at', ne.endorser_consented_at,
            'revoked_at', ne.endorser_revoked_at
          ) order by ne.created_at)
          from network_endorsements ne
          left join wasla_identities wi3 on wi3.user_id = ne.subject_user_id
          where ne.endorser_user_id = v_user.id
        ), '[]'::jsonb),
        'received', coalesce((
          select jsonb_agg(jsonb_build_object(
            'endorser_wasla_code', wi4.wasla_code,
            'display_consented_at', ne.subject_consented_at,
            'display_revoked_at', ne.subject_revoked_at
          ) order by ne.created_at)
          from network_endorsements ne
          left join wasla_identities wi4 on wi4.user_id = ne.endorser_user_id
          where ne.subject_user_id = v_user.id and ne.endorser_revoked_at is null
        ), '[]'::jsonb)
      ),

      'networkConsentLog', coalesce((
        select jsonb_agg(jsonb_build_object('action', l.action, 'created_at', l.created_at) order by l.id)
        from circle_consent_log l where l.actor_user_id = v_user.id
      ), '[]'::jsonb),

      -- WR-66 (ADR 0328): جداولُه مالكًا أو سائقًا، ومقاعدُه في جداولِ غيرِه، وتوابعُه المُدارون.
      'mobilityRoutines', jsonb_build_object(
        'owned_or_driven', coalesce((
          select jsonb_agg(jsonb_build_object(
            'role', case when r.owner_user_id = v_user.id then 'owner' else 'driver' end,
            'label', r.label, 'status', r.status, 'weekdays', r.weekdays,
            'pickup_time', to_char(r.pickup_time, 'HH24:MI'), 'window_minutes', r.window_minutes,
            'pickup_label', r.pickup_label, 'dropoff_label', r.dropoff_label,
            'created_at', r.created_at,
            'days', (select count(*) from mobility_routine_days d where d.routine_id = r.id)
          ) order by r.created_at)
          from mobility_routines r
          where r.owner_user_id = v_user.id or r.driver_user_id = v_user.id
        ), '[]'::jsonb),
        'riding', (select count(*) from mobility_routine_passengers p where p.passenger_user_id = v_user.id),
        'viewing', (select count(*) from trip_status_viewers v where v.viewer_user_id = v_user.id)
      ),

      'managedDependents', coalesce((
        select jsonb_agg(jsonb_build_object('first_name', md.first_name, 'created_at', md.created_at)
               order by md.created_at)
        from managed_dependents md where md.guardian_user_id = v_user.id
      ), '[]'::jsonb),

      'riderProfile', case when v_rider.id is null then '{}'::jsonb else jsonb_build_object(
        'rating_average', v_rider.rating_average,
        'rating_count', v_rider.rating_count,
        'created_at', v_rider.created_at
      ) end,

      -- orderMessages (WR-04): ما كتبَه هوَ في محادثةِ الطلبِ — لا رسائلُ الطرفِ الآخرِ.
      'orderMessages', coalesce((
        select jsonb_agg(jsonb_build_object(
          'order_id', om.order_id,
          'sender_role', om.sender_role,
          'body', om.body,
          'created_at', om.created_at
        ) order by om.seq)
        from order_messages om where om.sender_user_id = v_user.id
      ), '[]'::jsonb),

      -- directMessages (WR-72): ما كتبَه هوَ في المحادثةِ المباشرة، وطرفُه في كلِّ علاقةٍ وإعداداتُه هوَ،
      -- ومكالماتٌ بدأها — لا رسائلُ الطرفِ الآخرِ ولا معرّفُه ولا اسمُه ولا معرّفُ الغرفة، والحظرُ لا يُخفي
      -- عن صاحبِ البيانةِ ما كتبَه.
      'directMessages', jsonb_build_object(
        'messages', coalesce((
          select jsonb_agg(jsonb_build_object(
            'sender_role', dm.sender_role,
            'kind', dm.kind,
            'body', dm.body,
            'created_at', dm.created_at
          ) order by dm.created_at, dm.seq)
          from direct_messages dm
          where dm.sender_user_id = v_user.id and dm.deleted_at is null
        ), '[]'::jsonb),
        'relationships', coalesce((
          select jsonb_agg(case when dt.rider_user_id = v_user.id then jsonb_build_object(
              'my_role', 'rider',
              'created_at', dt.created_at,
              'favorite_at', dt.rider_favorite_at,
              'allow_driver_anytime', dt.rider_allows_driver_anytime
            ) else jsonb_build_object(
              'my_role', 'driver',
              'created_at', dt.created_at,
              'accept_offline', dt.driver_accepts_offline
            ) end order by dt.created_at)
          from direct_threads dt
          where dt.rider_user_id = v_user.id or dt.driver_user_id = v_user.id
        ), '[]'::jsonb),
        'calls', coalesce((
          select jsonb_agg(jsonb_build_object(
            'caller_role', dc.caller_role,
            'state', dc.state,
            'outcome', dc.outcome,
            'created_at', dc.created_at,
            'answered_at', dc.answered_at,
            'ended_at', dc.ended_at
          ) order by dc.created_at)
          from direct_calls dc where dc.caller_user_id = v_user.id
        ), '[]'::jsonb)
      ),

      'savedPlaces', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', sp.kind,
          'label', sp.label,
          'latitude', st_y(sp.point::geometry),
          'longitude', st_x(sp.point::geometry),
          'created_at', sp.created_at
        ) order by sp.created_at)
        from saved_places sp where sp.user_id = v_user.id
      ), '[]'::jsonb),

      -- orders: بلا `assigned_driver_id` ولا اسمِ سائقٍ — حقُّ الوصولِ في
      -- بيانتِه لا نافذةٌ على الطرفِ الآخرِ. ويُنزَّلُ **أنَّ سائقاً أُسنِدَ**
      -- لأنَّ ذاكَ واقعةُ رحلتِه، لا **مَن هوَ**.
      'orders', coalesce((
        select jsonb_agg(jsonb_build_object(
          'service', o.service,
          'status', o.status,
          'pickup_label', o.pickup_label,
          'dropoff_label', o.dropoff_label,
          'pickup_latitude', st_y(o.pickup::geometry),
          'pickup_longitude', st_x(o.pickup::geometry),
          'dropoff_latitude', st_y(o.dropoff::geometry),
          'dropoff_longitude', st_x(o.dropoff::geometry),
          'notes', o.notes,
          'driver_was_assigned', (o.assigned_driver_id is not null),
          'matched_at', o.matched_at,
          'started_at', o.started_at,
          'completed_at', o.completed_at,
          'cancelled_reason', o.cancelled_reason,
          'created_at', o.created_at
        ) order by o.created_at)
        from orders o
        where v_rider.id is not null and o.rider_id = v_rider.id
      ), '[]'::jsonb),

      -- ratings: ما أعطاه وما نالَه. وفي المنالِ **لا مَن كتبَه**.
      'ratings', coalesce((
        select jsonb_agg(jsonb_build_object(
          'direction', r.direction,
          'role', case when r.rater_user_id = v_user.id then 'given' else 'received' end,
          'stars', r.stars,
          'comment', r.comment,
          'is_flagged', r.is_flagged,
          'created_at', r.created_at
        ) order by r.created_at)
        from ratings r
        where r.rater_user_id = v_user.id or r.ratee_user_id = v_user.id
      ), '[]'::jsonb),

      'consents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', uc.kind,
          'version', uc.version,
          'accepted_at', uc.accepted_at
        ) order by uc.accepted_at)
        from user_consents uc where uc.user_id = v_user.id
      ), '[]'::jsonb),

      'notificationsReceived', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', un.kind,
          'channel', un.channel,
          'payload', un.payload,
          'created_at', un.created_at,
          'read_at', un.read_at
        ) order by un.created_at)
        from user_notifications un where un.user_id = v_user.id
      ), '[]'::jsonb),

      -- supportTickets: نصُّ شكواه والرَدُّ عليها. بلا `claimed_by_user_id`
      -- ولا `resolved_by_user_id`: هُويّةُ موظَّفِ الدعمِ ليست بيانتَه.
      'supportTickets', coalesce((
        select jsonb_agg(jsonb_build_object(
          'type', st.type,
          'message', st.message,
          'status', st.status,
          'resolution', st.resolution,
          'created_at', st.created_at,
          'resolved_at', st.resolved_at,
          'lost_at', st.lost_at
        ) order by st.created_at)
        from support_tickets st
        where st.rider_id is not null and v_rider.id is not null and st.rider_id = v_rider.id
      ), '[]'::jsonb),

      'safetyIncidents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'reporter_role', si.reporter_role,
          'status', si.status,
          'decision', si.decision,
          'last_known_latitude', st_y(si.last_known_location::geometry),
          'last_known_longitude', st_x(si.last_known_location::geometry),
          'created_at', si.created_at,
          'decided_at', si.decided_at
        ) order by si.created_at)
        from safety_incidents si where si.reporter_user_id = v_user.id
      ), '[]'::jsonb),

      -- auditTrail: الفعلُ وختمُه. **بلا `payload`** — قد يحملُ بيانةَ غيرِه،
      -- ومصدرُ حقيقةِ بيانتِه هوَ الأقسامُ أعلاه لا حِمْلُ سجلٍّ.
      'auditTrail', coalesce((
        select jsonb_agg(jsonb_build_object(
          'action', al.action,
          'entity_type', al.entity_type,
          'created_at', al.created_at
        ) order by al.created_at)
        from audit_log al where al.actor_user_id = v_user.id
      ), '[]'::jsonb),

      -- broadcastsReceived: بلا `chat_id` ولا `claim_token` — معرّفُ محادثةٍ
      -- ورمزٌ نافذٌ. ويُنزَّلُ أنَّه بُلِّغَ ومتى.
      'broadcastsReceived', coalesce((
        select jsonb_agg(jsonb_build_object(
          'status', br.status,
          'language_code', br.language_code,
          'sent_at', br.sent_at,
          'created_at', br.created_at
        ) order by br.created_at)
        from broadcast_recipients br where br.user_id = v_user.id
      ), '[]'::jsonb),

      -- tripTrackingTokens: **وجودُ** رابطِ مشاركةٍ لا قيمتُه. رمزٌ نافذٌ في
      -- ملفٍّ يُنزَّلُ على جهازٍ هوَ مفتاحٌ عاملٌ بيدِ مَن يقرأُ الملفَّ.
      'tripTrackingTokens', coalesce((
        select jsonb_agg(jsonb_build_object(
          'created_at', tt.created_at,
          'expires_at', tt.expires_at,
          'revoked_at', tt.revoked_at,
          'token_disclosed', false
        ) order by tt.created_at)
        from trip_tracking_tokens tt where tt.created_by_user_id = v_user.id or (tt.created_by_user_id is null and tt.created_by = p_telegram_id)
      ), '[]'::jsonb),

      -- identityBar: **أثرُ حذفٍ سابقٍ إن كانَ**. ولا تُنزَّلُ التجزئةُ نفسُها:
      -- سِلسِلةُ ستّينَ خانةً لا تُفيدُ صاحبَها شيئاً، وإخراجُها يُسلِّمُ لمَن
      -- يقرأُ الملفَّ **مفتاحَ مطابقةٍ** يُثبِتُ به أنَّ فلاناً هوَ فلانٌ.
      -- والمُنزَّلُ هوَ الحكمُ الذي يمسُّه: أمحظورٌ هوَ، وكم مرّةً حُذِفَ،
      -- وهل حُمِلَ تقييمُه (ADR 0113).
      'identityBar', coalesce((
        select jsonb_build_object(
          'is_blocked', im.is_blocked,
          'erasure_count', im.erasure_count,
          'rating_count_carried', im.rating_count,
          'first_marked_at', im.first_marked_at,
          'last_marked_at', im.last_marked_at,
          'hash_disclosed', false
        )
        from identity_marks im
        where im.telegram_hash = identity_hash(p_telegram_id::text)
      ), 'null'::jsonb),

      -- ═══ منظومةُ الإحالةِ (WR-45) ═════════════════════════════════════
      -- **تُبنى للدورَينِ ولا تُخفى بشرطٍ** (قاعدةُ أقسامِ السائقِ نفسُها):
      -- للراكبِ تُقرأُ فارغةً أو ناقصةً وهذا قولٌ صادقٌ: لا زيارةَ ولا سجلَّ
      -- مسوّقٍ له.

      -- referralVisits: زياراتُهُ لروابطِ الإحالةِ — بلا `visitor_hash`:
      -- بصمةٌ شبهُ مُعرِّفٍ لا تُعني صاحبَها شيئاً في ملفِّه.
      'referralVisits', coalesce((
        select jsonb_agg(jsonb_build_object(
          'code', rv.code,
          'channel', rv.channel,
          'target', rv.target,
          'created_at', rv.created_at
        ) order by rv.created_at)
        from referral_visits rv where rv.telegram_id = p_telegram_id
      ), '[]'::jsonb),

      -- referralAttribution: إن أُحيلَ — مَن أُحيلَ منه (كودٌ لا اسمٌ) ومتى.
      -- الكودُ يكفيه: هُويّةُ المسوّقِ بيانتُهُ لا بيانتُهُ.
      'referralAttribution', coalesce((
        select jsonb_build_object(
          'code', ra.code,
          'kind', ra.kind,
          'channel', ra.source,
          'attributed_at', ra.attributed_at
        )
        from referral_attributions ra where ra.user_id = v_user.id
      ), 'null'::jsonb),

      -- referralMarketer: سجلُّهُ إن كانَ مسوّقًا (السائقُ الشريكُ) — منقوصًا
      -- بلا `telegram_id` ولا بريدٍ ولا هاتفٍ: معرّفاتٌ في ملفٍّ يُقرأُ خارجَ
      -- حسابِهِ، والتنزيلُ يقولُ ما في القاعدةِ لا ما يُفتحُ به البابُ.
      'referralMarketer', case when v_driver.id is null then '{}'::jsonb else (
        select jsonb_build_object(
          'kind', rm.kind,
          'status', rm.status,
          'code', rc.code,
          'terms_accepted_at', rm.terms_accepted_at,
          'created_at', rm.created_at
        )
        from referral_marketers rm
        left join referral_codes rc on rc.marketer_id = rm.id and rc.status = 'active'
        where rm.driver_id = v_driver.id
        limit 1
      ) end,

      -- referralCommissions: دفترُ عمولاتِهِ (سجلٌّ ماليٌّ يُنزَّلُ كما هو).
      'referralCommissions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', cl.kind,
          'reason', cl.reason,
          'amount', cl.amount,
          'currency', cl.currency,
          'status', cl.status,
          'eligible_at', cl.eligible_at,
          'decided_at', cl.decided_at,
          'paid_at', cl.paid_at,
          'created_at', cl.created_at
        ) order by cl.created_at)
        from commission_ledger cl
        where v_driver.id is not null
          and cl.marketer_id in (select id from referral_marketers where driver_id = v_driver.id)
      ), '[]'::jsonb),

      -- referralPayouts: دفعاتُ صرفِهِ — إيصالاتٌ ماليّةٌ منَ الإدارةِ.
      'referralPayouts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'amount', cp.amount,
          'currency', cp.currency,
          'status', cp.status,
          'method', cp.method,
          'paid_at', cp.paid_at,
          'created_at', cp.created_at
        ) order by cp.created_at)
        from commission_payouts cp
        where v_driver.id is not null
          and cp.marketer_id in (select id from referral_marketers where driver_id = v_driver.id)
      ), '[]'::jsonb),

      -- ═══ أقسامُ السائقِ (`SD-12`) ═══════════════════════════════════════
      -- **تُبنى للدورَينِ ولا تُخفى بشرطٍ**: قسمٌ يظهرُ لدورٍ ويغيبُ لدورٍ يجعلُ
      -- شكلَ الحزمةِ مُتغيِّراً، فيكسرُ كلَّ قارئٍ آليٍّ لها. وللراكبِ تُقرأُ
      -- فارغةً — وذاكَ **قولٌ صادقٌ**: لا صفَّ سياقةٍ له.

      'driverProfile', case when v_driver.id is null then '{}'::jsonb else jsonb_build_object(
        'verification_status', v_driver.verification_status,
        'vehicle_type', v_driver.vehicle_type,
        'vehicle_year', v_driver.vehicle_year,
        'plate_number', v_driver.plate_number,
        'national_id_present', (v_driver.national_id is not null),
        'preferred_area_label', v_driver.preferred_area_label,
        'rating_average', v_driver.rating_average,
        'rating_count', v_driver.rating_count,
        'created_at', v_driver.created_at
      ) end,

      -- **رقمُ الهويّةِ لا يُنزَّلُ نصّاً**: صاحبُه يعرفُه، وحزمةُ تنزيلٍ تُرسَلُ
      -- في محادثةٍ تُقرأُ في هاتفٍ مسروقٍ. فيُقالُ **أمُسجَّلٌ هوَ** لا ما هوَ.

      'driverDocuments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'doc_type', dd.doc_type,
          'status', dd.status,
          'expires_at', dd.expires_at,
          'review_note', dd.review_note,
          'submitted_at', dd.submitted_at,
          'reviewed_at', dd.reviewed_at,
          'file_disclosed', false
        ) order by dd.submitted_at)
        from driver_documents dd
        where v_driver.id is not null and dd.driver_id = v_driver.id
      ), '[]'::jsonb),

      'driverAvailability', coalesce((
        select jsonb_agg(jsonb_build_object(
          'is_available', da.is_available,
          'changed_at', da.changed_at
        ) order by da.changed_at)
        from driver_availability da
        where v_driver.id is not null and da.driver_id = v_driver.id
      ), '[]'::jsonb),

      'groupMemberships', coalesce((
        select jsonb_agg(jsonb_build_object(
          'chat_id', gm.chat_id,
          'status', gm.status,
          'source', gm.source,
          'reason', gm.reason,
          'requested_at', gm.requested_at,
          'decided_at', gm.decided_at
        ) order by gm.requested_at)
        from group_memberships gm
        where v_driver.id is not null and gm.driver_id = v_driver.id
      ), '[]'::jsonb),

      'driverCapabilities', coalesce((
        select jsonb_agg(jsonb_build_object(
          'service', dc.service,
          'is_enabled', dc.is_enabled,
          'updated_at', dc.updated_at
        ) order by dc.service)
        from driver_capabilities dc
        where v_driver.id is not null and dc.driver_id = v_driver.id
      ), '[]'::jsonb),

      'driverAttendance', coalesce((
        select jsonb_agg(jsonb_build_object(
          'is_available', al.is_available,
          'source', al.source,
          'changed_at', al.changed_at
        ) order by al.changed_at)
        from attendance_log al
        where v_driver.id is not null and al.driver_id = v_driver.id
      ), '[]'::jsonb),

      -- **تاريخُ الموضعِ مُسقَّفٌ والسقفُ مُعلَنٌ في الحزمةِ نفسِها**: صفوفُه
      -- تُكتَبُ كلَّ ثوانٍ، فسائقٌ عملَ شهراً قد يُخرِجُ مئاتَ الآلافِ من
      -- الصفوفِ في `jsonb` واحدٍ — فتسقطُ الدالّةُ بالذاكرةِ ولا يَنزِلُ شيءٌ.
      -- والصادقُ أن يُقالَ للإنسانِ **كم أُخرِجَ وما السقفُ ومن أيِّ طرفٍ**، لا
      -- أن يُقطَعَ صامتاً (`ح-5`).
      'driverLocationHistory', jsonb_build_object(
        'cap', 5000,
        'newest_first', true,
        'rows', coalesce((
          select jsonb_agg(jsonb_build_object(
            'latitude', st_y(h.position::geometry),
            'longitude', st_x(h.position::geometry),
            'accuracy_m', h.accuracy_m,
            'quality', h.quality,
            'source', h.source,
            'recorded_at', h.recorded_at
          ) order by h.recorded_at desc)
          from (
            select dlh.position, dlh.accuracy_m, dlh.quality, dlh.source, dlh.recorded_at
              from driver_location_history dlh
             where v_driver.id is not null and dlh.driver_id = v_driver.id
             order by dlh.recorded_at desc
             limit 5000
          ) h
        ), '[]'::jsonb)
      ),

      'trackingSessions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'started_at', ts.started_at,
          'last_fix_at', ts.last_fix_at,
          'ended_at', ts.ended_at,
          'end_reason', ts.end_reason,
          'fixes', ts.last_sequence
        ) order by ts.started_at)
        from tracking_sessions ts
        where v_driver.id is not null and ts.driver_id = v_driver.id
      ), '[]'::jsonb),

      -- **العرضُ يُنزَّلُ ولا يُنزَّلُ معَه طلبُ راكبٍ**: القرارُ واقعةُ السائقِ،
      -- وموضعُ الراكبِ ووجهتُه بيانةُ غيرِه.
      'orderOffers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'round', oo.round,
          'status', oo.status,
          'distance_km', oo.distance_km,
          'expires_at', oo.expires_at,
          'responded_at', oo.responded_at,
          'created_at', oo.created_at
        ) order by oo.created_at)
        from order_offers oo
        where v_driver.id is not null and oo.driver_id = v_driver.id
      ), '[]'::jsonb),

      'unsubscribedClaims', coalesce((
        select jsonb_agg(jsonb_build_object(
          'position', uc.position,
          'outcome', uc.outcome,
          'opened_at', uc.opened_at,
          'closed_at', uc.closed_at
        ) order by uc.opened_at)
        from unsubscribed_claims uc
        where v_driver.id is not null and uc.driver_id = v_driver.id
      ), '[]'::jsonb),

      'subscriptions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'plan', s.plan,
          'status', s.status,
          'trial_ends_at', s.trial_ends_at,
          'current_period_end', s.current_period_end,
          'price_amount', s.price_amount,
          'currency', s.currency,
          'cancel_at_period_end', s.cancel_at_period_end,
          'cancellation_requested_at', s.cancellation_requested_at,
          'cancellation_reason', s.cancellation_reason,
          'created_at', s.created_at
        ) order by s.created_at)
        from subscriptions s
        where v_driver.id is not null and s.driver_id = v_driver.id
      ), '[]'::jsonb),

      'subscriptionInvoices', coalesce((
        select jsonb_agg(jsonb_build_object(
          'invoice_number', si.invoice_number,
          'invoice_year', si.invoice_year,
          'amount_minor', si.amount_minor,
          'currency', si.currency,
          'plan', si.plan,
          'issued_at', si.issued_at
        ) order by si.issued_at)
        from subscription_invoices si
        where v_driver.id is not null and si.driver_id = v_driver.id
      ), '[]'::jsonb),

      'subscriptionRefunds', coalesce((
        select jsonb_agg(jsonb_build_object(
          'amount_minor', sr.amount_minor,
          'currency', sr.currency,
          'destination', sr.destination,
          'reason', sr.reason,
          'reference', sr.reference,
          'created_at', sr.created_at
        ) order by sr.created_at)
        from subscription_refunds sr
        where v_driver.id is not null and sr.driver_id = v_driver.id
      ), '[]'::jsonb),

      -- **الرصيدُ لا يُحسَبُ ههنا**: مصدرُ حقيقتِه `subscription_wallet_balance`،
      -- وجمعٌ ثانٍ في دالّةِ تنزيلٍ يجعلُ للمالِ حسابَينِ (القاعدة 0.6).
      'subscriptionWallets', case when v_driver.id is null then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object(
          'currency', sw.currency,
          'created_at', sw.created_at,
          'balance', subscription_wallet_balance(sw.driver_id)
        ))
        from subscription_wallets sw
        where sw.driver_id = v_driver.id
      ), '[]'::jsonb) end,

      'subscriptionWalletEntries', coalesce((
        select jsonb_agg(jsonb_build_object(
          'entry_kind', swe.entry_kind,
          'direction', swe.direction,
          'amount_minor', swe.amount_minor,
          'currency', swe.currency,
          'reason', swe.reason,
          'reference', swe.reference,
          'created_at', swe.created_at
        ) order by swe.created_at)
        from subscription_wallet_entries swe
        where v_driver.id is not null and swe.driver_id = v_driver.id
      ), '[]'::jsonb),

      'paymentTransactions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'purpose', pt.purpose,
          'amount_minor', pt.amount_minor,
          'currency', pt.currency,
          'provider', pt.provider,
          'status', pt.status,
          'created_at', pt.created_at
        ) order by pt.created_at)
        from payment_transactions pt
        where v_driver.id is not null and pt.payer_driver_id = v_driver.id
      ), '[]'::jsonb),

      'ledgerEntries', coalesce((
        select jsonb_agg(jsonb_build_object(
          'entry_type', le.entry_type,
          'amount_minor', le.amount_minor,
          'currency', le.currency,
          'created_at', le.created_at
        ) order by le.created_at)
        from ledger_entries le
        where v_driver.id is not null and le.driver_id = v_driver.id
      ), '[]'::jsonb),

      -- **الصادرُ يُنزَّلُ حالاً لا مضموناً**: `payload` فيه بيانةُ طلبٍ لراكبٍ
      -- ونصُّ رسالةٍ، وإخراجُه يجعلُ حزمةَ السائقِ نافذةً على غيرِه.
      'notificationsSent', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', no2.kind,
          'status', no2.status,
          'attempts', no2.attempts,
          'delivered_at', no2.delivered_at,
          'error_code', no2.error_code,
          'created_at', no2.created_at,
          'payload_disclosed', false
        ) order by no2.created_at)
        from notification_outbox no2
        where (v_driver.id is not null and no2.driver_id = v_driver.id)
           or no2.recipient_user_id = v_user.id
      ), '[]'::jsonb),

      'subscriptionNotices', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', sn.kind,
          'status', sn.status,
          'attempts', sn.attempts,
          'sent_at', sn.sent_at,
          'error_code', sn.error_code,
          'created_at', sn.created_at
        ) order by sn.created_at)
        from subscription_notices sn
        where v_driver.id is not null and sn.driver_id = v_driver.id
      ), '[]'::jsonb),

      -- moveOfferings (WR-89) ← move_offering_providers: عروضُه في سوقِ Move. لا معرّفاتٍ
      -- داخليّة؛ والحجوزُ عليها لعملائها لا له، فتُعَدُّ ولا تُسرَد.
      'moveOfferings', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind_code', o.kind_code,
          'attributes', o.attributes,
          'status', o.status,
          'bookings', (select count(*) from bookings b where b.offering_id = o.id),
          'created_at', o.created_at
        ) order by o.created_at)
        from move_offering_providers p
        join service_offerings o on o.id = p.offering_id
        where p.user_id = v_user.id
      ), '[]'::jsonb),

      -- moveBookings (WR-90) ← move_booking_customers: حجوزُه عميلًا وتقييمُه لكلٍّ منها.
      'moveBookings', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind_code', o.kind_code,
          'starts_at', b.starts_at,
          'ends_at', b.ends_at,
          'status', b.status,
          'rating', r.score,
          'created_at', b.created_at,
          'completed_at', b.completed_at
        ) order by b.created_at)
        from move_booking_customers c
        join bookings b on b.id = c.booking_id
        left join service_offerings o on o.id = b.offering_id
        left join booking_ratings r on r.booking_id = b.id
        where c.user_id = v_user.id
      ), '[]'::jsonb)
    )
  );
end;
$fn$;
