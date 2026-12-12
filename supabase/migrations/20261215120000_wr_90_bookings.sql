-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-90 — الحجوزاتُ ودورةُ حياتِها في سوقِ «استكشف» (المرحلةُ ٢ من
--   `docs/wasla-pro/20-move-marketplace.md`). جدولانِ جديدانِ:
--     - `booking_availability_windows` — نافذةُ توفّرٍ لموردٍ في مدينة.
--     - `bookings` — إلزامُ موردٍ في زمنٍ محدَّدٍ بحالةٍ وأربعِ انتقالاتٍ.
--
-- ## منعُ الحجزِ المزدوجِ في القاعدةِ لا في الذاكرة (ADR 0342)
--   قيدُ `exclude using gist (city_id with =, resource_ref with =,
--   tstzrange(starts_at, ends_at, '[)') with &&) where (status in
--   ('requested','confirmed'))` هوَ الضمانُ الوحيدُ: محرِّكُ PostgreSQL يفحصُه
--   عندَ كلِّ إدراجٍ تحتَ التزامنِ، فلا يمرُّ حجزانِ متداخلانِ لنفسِ الموردِ
--   ولو جاءَا من عمليتَينِ متوازيتَينِ. والفترةُ نصفُ مفتوحةٍ `[)` فالمتجاورةُ
--   لا تتداخل. والحجزُ الملغى أو المكتملُ خارجَ القيدِ فالإلغاءُ يُحرِّرُ الفتحةَ
--   بلا حذفٍ ولا كتابةٍ إضافيّة.
--   و`btree_gist` لازمٌ لمقارنةِ `uuid` و`text` بالتساوي داخلَ فهرسِ GiST.
--
-- ## لماذا لا فهرسُ تفرُّدٍ جزئيٌّ
--   قيدُ التفرُّدِ يعبِّرُ عن قيمةٍ واحدةٍ لا عن تقاطعِ فترتَين؛ ولا يُعبَّرُ عن
--   «لا يتقاطعان» بفهرسِ تفرُّدٍ إلّا بتحويلِ كلِّ لحظةٍ صفًّا. فالقيدُ الاستبعاديُّ
--   هوَ التعبيرُ المباشرُ، ويُقيَّمُ في المحرِّكِ نفسِه.
--
-- ## التوفّرُ شرطُ الإنشاء
--   `create_booking` يرفضُ حجزًا خارجَ كلِّ نافذةِ توفّرٍ مطابقةٍ (`OUTSIDE_AVAILABILITY`)،
--   ويُعيدُ الحجزَ نفسَه لمفتاحِ لا-تكرارٍ مُعادٍ (`created = false`)، ويرفضُ
--   إعادةَ المفتاحِ بحمولةٍ مختلفةٍ (`IDEMPOTENCY_CONFLICT`).
--
-- ## آلةُ الحالة
--   `requested` ← `confirmed` أو `cancelled`، و`confirmed` ← `cancelled` أو
--   `completed`. و`cancelled` و`completed` نهائيّتان. و`transition_booking`
--   تقفلُ الصفَّ `for update` فتُقرأُ الحالةُ وتُكتبُ في معاملةٍ واحدةٍ، ويُرفَضُ
--   الانتقالُ غيرُ القانونيِّ بـ`ILLEGAL_TRANSITION`.
--
-- ## لا جغرافيا جديدة
--   `city_id` عمودُ العزلِ الإلزاميُّ في هذا المستودعِ (القاعدة 0.4) وليسَ حقلَ
--   جغرافيا جديدًا: لا منطقةَ خدمةٍ ولا إحداثيّةَ ولا مسافةَ في هذَينِ الجدولَين.
--   وتكاملُ الجغرافيا معَ السوقِ خارجَ نطاقِ هذه الدفعةِ.
--
-- الحالة: منفَّذ فعلياً — 2026-12-12.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/booking/postgres-booking-repository.ts`.
--
-- ## التراجع (آمن قبلَ أيِّ كتابةٍ حقيقيّة)
--   `drop function` للدوالِّ الأربعِ، ثمَّ `drop table bookings, booking_availability_windows;`
--   بعدَ إعادةِ البوّابةِ السابقةِ. ولا بياناتَ تُمحى إن لم يكن قد كُتِبَ حجزٌ بعد.
-- ============================================================================

create extension if not exists btree_gist;

create table if not exists booking_availability_windows (
  id            uuid primary key default gen_random_uuid(),
  city_id       uuid not null references cities(id),
  resource_ref  text not null,
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  created_at    timestamptz not null default now(),
  constraint booking_availability_windows_window_valid check (ends_at > starts_at),
  constraint booking_availability_windows_resource_valid
    check (length(btrim(resource_ref)) between 1 and 200)
);
alter table booking_availability_windows enable row level security;
revoke all on table booking_availability_windows from public, anon, authenticated;
comment on table booking_availability_windows is
  'WR-90: نافذةُ توفّرٍ لموردٍ في مدينة — إعلانٌ قابلٌ للإلغاء، والحجزُ هوَ ما يُلزِم. KEEP / MOVE.';

create table if not exists bookings (
  id               uuid primary key default gen_random_uuid(),
  city_id          uuid not null references cities(id),
  resource_ref     text not null,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  status           text not null default 'requested',
  idempotency_key  text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint bookings_window_valid check (ends_at > starts_at),
  constraint bookings_resource_valid check (length(btrim(resource_ref)) between 1 and 200),
  constraint bookings_idempotency_key_valid
    check (length(btrim(idempotency_key)) between 1 and 200),
  constraint bookings_status_valid
    check (status in ('requested', 'confirmed', 'cancelled', 'completed')),
  constraint bookings_idempotency_key_unique unique (idempotency_key),
  constraint bookings_no_overlap exclude using gist (
    city_id with =,
    resource_ref with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status in ('requested', 'confirmed'))
);
alter table bookings enable row level security;
revoke all on table bookings from public, anon, authenticated;
comment on table bookings is
  'WR-90 (ADR 0342): حجزُ موردٍ في زمنٍ محدَّدٍ — قيدُ EXCLUDE يمنعُ التداخلَ النشطَ في القاعدةِ. KEEP / MOVE.';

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
    'updated_at', b.updated_at
  );
$fn$;
revoke all on function booking_record_json(bookings) from public, anon, authenticated;

create or replace function add_booking_availability(
  p_city_id uuid,
  p_resource_ref text,
  p_starts_at timestamptz,
  p_ends_at timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_window booking_availability_windows;
begin
  if p_resource_ref is null or length(btrim(p_resource_ref)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_RESOURCE');
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    return jsonb_build_object('ok', false, 'error', 'INVALID_WINDOW');
  end if;

  insert into booking_availability_windows (city_id, resource_ref, starts_at, ends_at)
  values (p_city_id, btrim(p_resource_ref), p_starts_at, p_ends_at)
  returning * into v_window;

  return jsonb_build_object(
    'ok', true,
    'window', jsonb_build_object(
      'id', v_window.id,
      'city_id', v_window.city_id,
      'resource_ref', v_window.resource_ref,
      'starts_at', v_window.starts_at,
      'ends_at', v_window.ends_at,
      'created_at', v_window.created_at
    )
  );
end;
$fn$;
revoke all on function add_booking_availability(uuid, text, timestamptz, timestamptz)
  from public, anon, authenticated;

create or replace function create_booking(
  p_city_id uuid,
  p_resource_ref text,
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
  v_booking bookings;
  v_existing bookings;
begin
  if p_resource_ref is null or length(btrim(p_resource_ref)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_RESOURCE');
  end if;
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_IDEMPOTENCY_KEY');
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    return jsonb_build_object('ok', false, 'error', 'INVALID_WINDOW');
  end if;

  select * into v_existing from bookings where idempotency_key = btrim(p_idempotency_key);
  if found then
    if v_existing.city_id <> p_city_id
       or v_existing.resource_ref <> btrim(p_resource_ref)
       or v_existing.starts_at <> p_starts_at
       or v_existing.ends_at <> p_ends_at then
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
    end if;
    return jsonb_build_object(
      'ok', true,
      'created', false,
      'booking', booking_record_json(v_existing)
    );
  end if;

  if not exists (
    select 1
      from booking_availability_windows w
     where w.city_id = p_city_id
       and w.resource_ref = btrim(p_resource_ref)
       and w.starts_at <= p_starts_at
       and w.ends_at >= p_ends_at
  ) then
    return jsonb_build_object('ok', false, 'error', 'OUTSIDE_AVAILABILITY');
  end if;

  begin
    insert into bookings (city_id, resource_ref, starts_at, ends_at, idempotency_key)
    values (p_city_id, btrim(p_resource_ref), p_starts_at, p_ends_at, btrim(p_idempotency_key))
    returning * into v_booking;
  exception
    -- التداخلُ والتفريدُ قد يقعانِ معًا لطلبٍ مُكرَّرٍ متطابقٍ، وترتيبُ فحصِ
    -- القيدَينِ ليسَ عقدًا. فنسألُ عن المفتاحِ أوّلًا في الحالتَينِ: إن وُجدَ
    -- مطابقًا فهذا إعادةُ طلبٍ لا تداخل، ولا يُعادُ إلّا بعدَ أن يُثبِتَ المنتصرُ
    -- صفَّه (القراءةُ في READ COMMITTED تأخذُ لقطةً جديدةً بعدَ الانتظار).
    when exclusion_violation then
      select * into v_existing from bookings where idempotency_key = btrim(p_idempotency_key);
      if found then
        if v_existing.city_id <> p_city_id
           or v_existing.resource_ref <> btrim(p_resource_ref)
           or v_existing.starts_at <> p_starts_at
           or v_existing.ends_at <> p_ends_at then
          return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
        end if;
        return jsonb_build_object(
          'ok', true,
          'created', false,
          'booking', booking_record_json(v_existing)
        );
      end if;
      return jsonb_build_object('ok', false, 'error', 'BOOKING_OVERLAP');
    when unique_violation then
      select * into v_existing from bookings where idempotency_key = btrim(p_idempotency_key);
      if not found then
        return jsonb_build_object('ok', false, 'error', 'STORE_ERROR');
      end if;
      if v_existing.city_id <> p_city_id
         or v_existing.resource_ref <> btrim(p_resource_ref)
         or v_existing.starts_at <> p_starts_at
         or v_existing.ends_at <> p_ends_at then
        return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
      end if;
      return jsonb_build_object(
        'ok', true,
        'created', false,
        'booking', booking_record_json(v_existing)
      );
  end;

  return jsonb_build_object(
    'ok', true,
    'created', true,
    'booking', booking_record_json(v_booking)
  );
end;
$fn$;
revoke all on function create_booking(uuid, text, timestamptz, timestamptz, text)
  from public, anon, authenticated;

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
  if p_to is null or p_to not in ('confirmed', 'cancelled', 'completed') then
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
    (v_booking.status = 'requested' and p_to in ('confirmed', 'cancelled'))
    or (v_booking.status = 'confirmed' and p_to in ('cancelled', 'completed'))
  ) then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;

  update bookings
     set status = p_to,
         updated_at = now()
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

create or replace function find_booking(
  p_booking_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_booking bookings;
begin
  select * into v_booking from bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('ok', true, 'booking', null);
  end if;
  return jsonb_build_object('ok', true, 'booking', booking_record_json(v_booking));
end;
$fn$;
revoke all on function find_booking(uuid) from public, anon, authenticated;
