-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-90، الشريحة الثانية. ثلاثة أمور:
--   (١) حالة `rejected`: رفض المزوّد طلبًا معلّقًا يختلف عن إلغائه، فالرفض قرار
--       المزوّد على `requested` فقط، والإلغاء قد يأتي من أيّ طرف. وكلاهما نهائي
--       ويحرّر الفترة، لأنّ قيد `bookings_no_overlap` يشمل `requested` و`confirmed`
--       فقط.
--   (٢) `completed_at`: وقت الإكمال الفعلي. هو مرساة نافذة التقييم، فلا تُحسب
--       النافذة من `updated_at` الذي قد يتغيّر لسبب آخر.
--   (٣) تقييم الحجز بعد إكماله فقط (قرار المالك في DEC-26):
--       - لا تقييم إلا لحجز `completed`، وإلا ⇒ `BOOKING_NOT_COMPLETED`.
--       - التقييم وتعديله مسموحان حتى `completed_at + booking_rating_edit_window_hours`.
--         القيمة الافتراضية 72 ساعة، مخزّنة في `platform_settings` لكل مدينة، فتُعدَّل
--         مركزيًّا بلا نشر. وتُقرأ بـ`get_setting_number` التي ترفع `MISSING_SETTING`
--         عند غياب الإعداد، فلا بديل صامت.
--       - بعد النافذة ⇒ `RATING_WINDOW_CLOSED` للطرف. ويبقى للمشرف الإخفاء والإظهار
--         بسبب من قائمة أسباب قياسية فقط، ولا يغيّر الدرجة ولا النصّ: لا يُعاد كتابة
--         صوت المستخدم.
--       - كلّ إنشاء وتعديل وإجراء إداري يُكتب في `booking_rating_audit`. هذا الجدول
--         للإلحاق فقط: المشغّل يرفض `update` و`delete`.
--       - تقييم واحد لكلّ حجز (`unique (booking_id)`). والمقيِّم الثاني بمرجع مختلف
--         ⇒ `RATING_RATER_MISMATCH`، فلا يكتب أحدٌ فوق تقييم غيره.
--       - درجة فقط بلا نصّ حرّ في هذه الشريحة. النصّ الحرّ بيانة شخصية محتملة،
--         وحاجز الحذف والتنزيل (`check-erasure-policy`) يشترط أن تُنزَّل كلّ بيانة
--         شخصية لصاحبها. ذلك يحتاج ربط المقيِّم بحسابه، فيأتي التعليق مع شريحة
--         الأطراف (WR-89)، ولا يُرسل نصّه إلى CORE حينها أيضًا (DEC-26).
--
-- ## ما لا تفعله هذه الهجرة
--   لا تربط `rater_ref` بطرف الحجز، فالحجز لا يحمل أطرافه بعد. ربط المقيِّم بالعميل
--   الفعلي يأتي مع شريحة المسار والهوية في «استكشف»، ومكتوب دينًا في STATUS.
--
-- ## الترتيب
--   الطابع 20261215130000 أكبر من أقصى طابع قائم (20261215120000). الطوابع أرقام
--   تسلسلية منذ WR-64 وليست تواريخ تقويم، والإنتاج يطبّق `--from <آخر>` حصرًا،
--   فطابع أصغر كان سيُتخطّى بصمت (`scripts/check-migration-order.ts`).
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/booking/postgres-booking-rating-repository.ts`
--   و`postgres-booking-repository.ts`.
--
-- ## التراجع (آمن قبل أيّ كتابة حقيقية)
--   `drop function rate_booking, moderate_booking_rating, find_booking_rating, booking_rating_json;`
--   `drop table booking_rating_audit, booking_ratings, booking_rating_admin_reasons;`
--   `drop function booking_rating_audit_append_only;` (بعد حذف الجدول ومشغّلاته)
--   `drop trigger cities_seed_booking_rating_reasons on cities;`
--   `drop function cities_seed_booking_rating_reasons_after_insert, seed_booking_rating_admin_reasons;`
--   ثمّ إعادة `transition_booking` و`booking_record_json` من الهجرة 20261215120000،
--   وإعادة قيد الحالة بلا `rejected`، وحذف `completed_at` وصفّ الإعداد.
-- ============================================================================

-- (١) و(٢) — الحالة الجديدة ووقت الإكمال ------------------------------------------
alter table bookings add column if not exists completed_at timestamptz;

update bookings set completed_at = updated_at
 where status = 'completed' and completed_at is null;

-- توسيعُ قيدِ الحالةِ وقيدُ اتّساقِ `completed_at` في طورِ العقدِ
-- (`20261215130100_wr_90_booking_status_contract.sql`) ثمّ المصادقة
-- (`20261215130200_wr_90_booking_status_validate.sql`)، كما في سابقة 20261018090100.

create or replace function booking_record_json(b bookings)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', b.id,
    'city_id', b.city_id,
    'resource_ref', b.resource_ref,
    'starts_at', b.starts_at,
    'ends_at', b.ends_at,
    'status', b.status,
    'idempotency_key', b.idempotency_key,
    'created_at', b.created_at,
    'updated_at', b.updated_at,
    'completed_at', b.completed_at
  );
$fn$;
revoke all on function booking_record_json(bookings) from public, anon, authenticated;

create or replace function transition_booking(
  p_booking_id uuid,
  p_to text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_booking bookings;
begin
  if p_to is null or p_to not in ('confirmed', 'rejected', 'cancelled', 'completed') then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;

  select * into v_booking from bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;

  if v_booking.status = p_to then
    return jsonb_build_object(
      'ok', true,
      'changed', false,
      'booking', booking_record_json(v_booking)
    );
  end if;

  if not (
    (v_booking.status = 'requested' and p_to in ('confirmed', 'rejected', 'cancelled'))
    or (v_booking.status = 'confirmed' and p_to in ('cancelled', 'completed'))
  ) then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;

  update bookings
     set status = p_to,
         updated_at = now(),
         completed_at = case when p_to = 'completed' then now() else completed_at end
   where id = p_booking_id
  returning * into v_booking;

  return jsonb_build_object(
    'ok', true,
    'changed', true,
    'booking', booking_record_json(v_booking)
  );
end;
$fn$;
revoke all on function transition_booking(uuid, text) from public, anon, authenticated;

-- (٣) نافذة التقييم: إعداد مركزي لكل مدينة -----------------------------------------
-- 72 ساعة هي قرار المالك (DEC-26)، لذلك ليست مؤقّتة (`is_provisional = false`).
insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select c.id, 'booking_rating_edit_window_hours', '72'::jsonb, 'number',
       'المدة بالساعات بعد إكمال الحجز التي يُقبل فيها تقييمه أو تعديله، وبعدها لا يتدخّل إلا المشرف بسبب قياسي (WR-90)',
       false
  from cities c
on conflict (city_id, key) do nothing;

-- أسباب التدخّل الإداري: قائمة بيانات مغلقة لكل مدينة (القاعدة 0.4)، لا نصّ حرّ ------
-- تُزرع لكل مدينة قائمة كما تُزرع `platform_settings`؛ فمدينة بلا أسباب لا تقبل تدخّلًا.
create table if not exists booking_rating_admin_reasons (
  city_id     uuid not null references cities(id) on delete cascade,
  code        text not null,
  label_ar    text not null,
  constraint booking_rating_admin_reasons_pkey primary key (city_id, code),
  constraint booking_rating_admin_reasons_code_valid check (code ~ '^[a-z][a-z0-9_]{2,63}$')
);
alter table booking_rating_admin_reasons enable row level security;
revoke all on table booking_rating_admin_reasons from public, anon, authenticated;
comment on table booking_rating_admin_reasons is
  'WR-90: الأسباب القياسية لإخفاء تقييم حجز أو إظهاره بعد النافذة. KEEP / MOVE.';

-- البذرُ دالّةٌ واحدة: للمدنِ القائمةِ الآن، ولكلِّ مدينةٍ تُنشأُ لاحقًا بمُنبِّهٍ على `cities`
-- كـ`cities_seed_settings` — وإلّا فمدينةٌ جديدةٌ لا تقبلُ تدخّلًا إداريًّا أبدًا
-- (عيبٌ أمسكَه CI 49053401841: مدينةٌ أنشأها اختبارٌ سابقٌ بلا أسباب).
-- `on delete cascade` كسابقتَيه: سجلُّ التدقيقِ يشيرُ إلى السببِ بمفتاحٍ مركَّب،
-- فمدينةٌ لها تدقيقٌ لا تُحذَفُ أصلًا، ومدينةٌ بلا تدقيقٍ تُحذَفُ بأسبابِها.
create or replace function seed_booking_rating_admin_reasons(p_city uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into booking_rating_admin_reasons (city_id, code, label_ar)
  select p_city, r.code, r.label_ar
    from (values
      ('abusive_content', 'محتوى مسيء أو مخالف'),
      ('personal_data', 'يكشف بيانات شخصية'),
      ('fraud_suspected', 'اشتباه تلاعب أو احتيال'),
      ('legal_request', 'طلب جهة مختصة'),
      ('restore_after_review', 'إظهار بعد مراجعة')
    ) as r(code, label_ar)
  on conflict (city_id, code) do nothing;
end $$;

create or replace function cities_seed_booking_rating_reasons_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform seed_booking_rating_admin_reasons(new.id);
  return null;
end $$;

revoke all on function seed_booking_rating_admin_reasons(uuid) from public, anon, authenticated;
revoke all on function cities_seed_booking_rating_reasons_after_insert() from public, anon, authenticated;

drop trigger if exists cities_seed_booking_rating_reasons on cities;
create trigger cities_seed_booking_rating_reasons
  after insert on cities
  for each row execute function cities_seed_booking_rating_reasons_after_insert();

select seed_booking_rating_admin_reasons(c.id) from cities c;

create table if not exists booking_ratings (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references bookings(id),
  city_id     uuid not null references cities(id),
  rater_ref   text not null,
  score       smallint not null,
  hidden      boolean not null default false,
  edit_count  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint booking_ratings_booking_unique unique (booking_id),
  constraint booking_ratings_score_valid check (score between 1 and 5),
  constraint booking_ratings_rater_valid check (length(btrim(rater_ref)) between 1 and 200),
  constraint booking_ratings_edit_count_valid check (edit_count >= 0)
);
alter table booking_ratings enable row level security;
revoke all on table booking_ratings from public, anon, authenticated;
comment on table booking_ratings is
  'WR-90: تقييم حجز مكتمل (درجة بلا نصّ)، واحد لكل حجز، ويُعدَّل داخل النافذة المركزية فقط. KEEP / MOVE.';

create table if not exists booking_rating_audit (
  id           bigint generated always as identity primary key,
  rating_id    uuid not null references booking_ratings(id),
  booking_id   uuid not null references bookings(id),
  city_id      uuid not null references cities(id),
  action       text not null,
  actor_ref    text not null,
  reason_code  text,
  old_score    smallint,
  new_score    smallint,
  old_hidden   boolean,
  new_hidden   boolean,
  at           timestamptz not null default now(),
  constraint booking_rating_audit_action_valid
    check (action in ('created', 'edited', 'admin_hidden', 'admin_restored')),
  constraint booking_rating_audit_reason_fk
    foreign key (city_id, reason_code) references booking_rating_admin_reasons(city_id, code),
  constraint booking_rating_audit_admin_has_reason
    check ((action in ('admin_hidden', 'admin_restored')) = (reason_code is not null))
);
alter table booking_rating_audit enable row level security;
revoke all on table booking_rating_audit from public, anon, authenticated;
comment on table booking_rating_audit is
  'WR-90: سجلّ إلحاق فقط لكل تغيير في تقييم حجز، والمشغّل يرفض التعديل والحذف. KEEP / MOVE.';

create or replace function booking_rating_audit_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $fn$
begin
  raise exception 'BOOKING_RATING_AUDIT_APPEND_ONLY' using errcode = 'P0001';
end;
$fn$;
-- دالّةُ مشغّلٍ لا تُنادى مباشرةً؛ وتنفيذُها يُسحَبُ من الأدوارِ العامّةِ كسابقةِ
-- `circle_consent_log_append_only` (20261201120000)، فسطحُ الصلاحيّاتِ صفرٌ.
revoke all on function booking_rating_audit_append_only() from public, anon, authenticated;

drop trigger if exists booking_rating_audit_no_update on booking_rating_audit;
create trigger booking_rating_audit_no_update
  before update or delete on booking_rating_audit
  for each row execute function booking_rating_audit_append_only();

drop trigger if exists booking_rating_audit_no_truncate on booking_rating_audit;
create trigger booking_rating_audit_no_truncate
  before truncate on booking_rating_audit
  for each statement execute function booking_rating_audit_append_only();

create or replace function booking_rating_json(r booking_ratings, p_closes_at timestamptz)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', r.id,
    'booking_id', r.booking_id,
    'city_id', r.city_id,
    'rater_ref', r.rater_ref,
    'score', r.score,
    'hidden', r.hidden,
    'edit_count', r.edit_count,
    'created_at', r.created_at,
    'updated_at', r.updated_at,
    'edit_closes_at', p_closes_at
  );
$fn$;
revoke all on function booking_rating_json(booking_ratings, timestamptz)
  from public, anon, authenticated;

create or replace function rate_booking(
  p_booking_id uuid,
  p_rater_ref text,
  p_score integer
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_booking  bookings;
  v_rating   booking_ratings;
  v_closes   timestamptz;
begin
  if p_rater_ref is null or length(btrim(p_rater_ref)) not between 1 and 200 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_RATING');
  end if;
  if p_score is null or p_score not between 1 and 5 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_RATING');
  end if;

  -- قفل الحجز أوّلًا يجعل تقييمين متزامنين للحجز نفسه يتسلسلان هنا، فيرى الثاني
  -- صفّ الأوّل بعد تثبيته (READ COMMITTED تأخذ لقطة جديدة لكلّ عبارة).
  select * into v_booking from bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;
  if v_booking.status <> 'completed' then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_COMPLETED');
  end if;

  v_closes := v_booking.completed_at
    + make_interval(hours => get_setting_number(v_booking.city_id, 'booking_rating_edit_window_hours')::integer);
  if now() >= v_closes then
    return jsonb_build_object('ok', false, 'error', 'RATING_WINDOW_CLOSED');
  end if;

  select * into v_rating from booking_ratings where booking_id = p_booking_id;
  if not found then
    insert into booking_ratings (booking_id, city_id, rater_ref, score)
    values (p_booking_id, v_booking.city_id, btrim(p_rater_ref), p_score)
    returning * into v_rating;
    insert into booking_rating_audit (rating_id, booking_id, city_id, action, actor_ref, new_score)
    values (v_rating.id, p_booking_id, v_rating.city_id, 'created', v_rating.rater_ref, v_rating.score);
    return jsonb_build_object(
      'ok', true, 'created', true, 'changed', true,
      'rating', booking_rating_json(v_rating, v_closes)
    );
  end if;

  if v_rating.rater_ref <> btrim(p_rater_ref) then
    return jsonb_build_object('ok', false, 'error', 'RATING_RATER_MISMATCH');
  end if;

  if v_rating.score = p_score then
    return jsonb_build_object(
      'ok', true, 'created', false, 'changed', false,
      'rating', booking_rating_json(v_rating, v_closes)
    );
  end if;

  insert into booking_rating_audit (rating_id, booking_id, city_id, action, actor_ref, old_score, new_score)
  values (v_rating.id, p_booking_id, v_rating.city_id, 'edited', v_rating.rater_ref, v_rating.score, p_score);
  update booking_ratings
     set score = p_score,
         edit_count = edit_count + 1,
         updated_at = now()
   where id = v_rating.id
  returning * into v_rating;

  return jsonb_build_object(
    'ok', true, 'created', false, 'changed', true,
    'rating', booking_rating_json(v_rating, v_closes)
  );
end;
$fn$;
revoke all on function rate_booking(uuid, text, integer) from public, anon, authenticated;

create or replace function moderate_booking_rating(
  p_booking_id uuid,
  p_admin_ref text,
  p_reason_code text,
  p_hidden boolean
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_booking bookings;
  v_rating  booking_ratings;
  v_closes  timestamptz;
begin
  if p_admin_ref is null or length(btrim(p_admin_ref)) not between 1 and 200 or p_hidden is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if p_reason_code is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_ADMIN_REASON');
  end if;

  select * into v_booking from bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;
  if not exists (select 1 from booking_rating_admin_reasons
                  where city_id = v_booking.city_id and code = p_reason_code) then
    return jsonb_build_object('ok', false, 'error', 'INVALID_ADMIN_REASON');
  end if;
  select * into v_rating from booking_ratings where booking_id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'RATING_NOT_FOUND');
  end if;
  v_closes := v_booking.completed_at
    + make_interval(hours => get_setting_number(v_booking.city_id, 'booking_rating_edit_window_hours')::integer);

  if v_rating.hidden = p_hidden then
    return jsonb_build_object(
      'ok', true, 'created', false, 'changed', false,
      'rating', booking_rating_json(v_rating, v_closes)
    );
  end if;

  insert into booking_rating_audit
    (rating_id, booking_id, city_id, action, actor_ref, reason_code, old_hidden, new_hidden)
  values
    (v_rating.id, p_booking_id, v_rating.city_id,
     case when p_hidden then 'admin_hidden' else 'admin_restored' end,
     btrim(p_admin_ref), p_reason_code, v_rating.hidden, p_hidden);
  update booking_ratings set hidden = p_hidden, updated_at = now()
   where id = v_rating.id
  returning * into v_rating;

  return jsonb_build_object(
    'ok', true, 'created', false, 'changed', true,
    'rating', booking_rating_json(v_rating, v_closes)
  );
end;
$fn$;
revoke all on function moderate_booking_rating(uuid, text, text, boolean)
  from public, anon, authenticated;

create or replace function find_booking_rating(
  p_booking_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_booking bookings;
  v_rating  booking_ratings;
begin
  select * into v_booking from bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;
  select * into v_rating from booking_ratings where booking_id = p_booking_id;
  if not found then
    return jsonb_build_object('ok', true, 'rating', null);
  end if;
  return jsonb_build_object(
    'ok', true,
    'rating', booking_rating_json(
      v_rating,
      v_booking.completed_at
        + make_interval(hours => get_setting_number(v_booking.city_id, 'booking_rating_edit_window_hours')::integer)
    )
  );
end;
$fn$;
revoke all on function find_booking_rating(uuid) from public, anon, authenticated;
