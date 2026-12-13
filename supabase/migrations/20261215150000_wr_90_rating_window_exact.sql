-- migration-phase: switch
-- ============================================================================
-- الغرض: WR-90 — نافذةُ تعديلِ التقييمِ تُحسَبُ من الإعدادِ كما هوَ لا بعدَ تقريبِه (P4).
--
-- ## العيبُ المُثبَت
--   `get_setting_number(...)::integer` يُقرِّبُ العددَ (72.5 ⇒ 73، و0.4 ⇒ 0): إعدادٌ
--   كسريٌّ تضبطُه الإدارةُ مركزيًّا كان يُغيِّرُ النافذةَ بصمتٍ — ونصفُ ساعةٍ كانت تُغلِقُها
--   فورًا. اختبارُ `booking-rating-db` («نافذةٌ كسريّة») يُسقِطُ التعريفَ السابق.
--
-- ## الإصلاح
--   `create or replace` للدوالِّ الثلاثِ بالتوقيعِ نفسِه، والسطرُ الوحيدُ المتغيِّرُ فيها
--   `make_interval(secs => <ساعات> * 3600)`. الباقي منسوخٌ حرفًا من 20261215130000.
--
-- ## التراجع (code-only)
--   إعادةُ تعريفِ الدوالِّ من 20261215130000؛ لا بياناتَ تتغيّر.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/booking/postgres-booking-rating-repository.ts`.
-- ============================================================================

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
    + make_interval(secs => get_setting_number(v_booking.city_id, 'booking_rating_edit_window_hours') * 3600);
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
    + make_interval(secs => get_setting_number(v_booking.city_id, 'booking_rating_edit_window_hours') * 3600);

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
        + make_interval(secs => get_setting_number(v_booking.city_id, 'booking_rating_edit_window_hours') * 3600)
    )
  );
end;
$fn$;
revoke all on function find_booking_rating(uuid) from public, anon, authenticated;
