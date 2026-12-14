-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-97 — انتهاءُ مهلةِ الحجزِ المعلَّق (`requested`) وتحريرُ موردِه.
--
-- ## العيبُ الذي تُغلِقُه
--   حجزٌ `requested` يُشغِلُ الموردَ (قيدُ `bookings_no_overlap` وإشغالاتُ WR-96) حتّى يُؤكِّدَه
--   المزوّدُ أو يرفضَه أو يُلغيَه العميل. فإن لم يفعلْ أحدٌ شيئًا بقيَ الموردُ محجوبًا إلى الأبد،
--   ولو مضى وقتُ الخدمةِ نفسُه. ولا كانسَ ولا مهلة.
--
-- ## القاعدة (محافظةٌ وقابلةٌ للعكس)
--   مهلةُ الطلبِ المعلَّقِ `hold_expires_at` = `starts_at`: طلبٌ لم يُؤكَّدْ حتّى بدايةِ وقتِه لا
--   يمكنُ أن يُخدَمَ كما طُلِب، فيصيرُ `expired` ويُحرِّرُ موردَه. مهلةٌ أقصرُ (مثلًا «يردُّ المزوّدُ
--   خلالَ ساعة») قرارُ منتَجٍ لم يُتَّخَذ؛ العمودُ يحملُها حينَ تُعتمَدُ دونَ تغييرِ هذه الآليّة.
--
-- ## ثلاثةُ مواضعَ تختمُ الانتهاء، وكلُّها تحتَ قفلِ الصفّ
--   1. `transition_booking` و`reschedule_booking`: تأكيدُ/رفضُ/إلغاءُ/إعادةُ جدولةِ طلبٍ انقضت مهلتُه
--      ⇒ `HOLD_EXPIRED` ويُختَمُ `expired`. فلا يفوزُ تأكيدٌ متأخّرٌ على كانسٍ ولا العكس.
--   2. الحجزُ الجديد: مُشغِّلُ `BEFORE` على `bookings` يختمُ الطلباتِ الميّتةَ المتقاطعةَ على
--      `resource_ref` نفسِه، و`move_sync_resource_claims` يختمُ المتقاطعةَ على الموردِ الحقيقيّ،
--      قبلَ فحصِ القيد. فالطلبُ الميّتُ لا يحجبُ حجزًا حيًّا في انتظارِ الكانس.
--   3. `expire_booking_holds(limit)`: كانسٌ دوريٌّ (عاملُ `expire-booking-holds`) بـ`skip locked`.
--   والحالةُ `expired` خارجَ شرطِ `bookings_no_overlap` وخارجَ `move_sync_resource_claims`، فتحريرُ
--   الموردِ أثرُ تغيّرِ الحالةِ نفسِه (لا مسارَ ثانٍ).
--
-- ## التراجع (لا فقدَ بيانات)
--   `drop trigger bookings_set_hold_and_expire_lapsed on bookings;` و`drop function
--   expire_booking_holds(integer), move_bookings_hold_before(), move_booking_hold_lapsed(bookings);`
--   ثمّ إعادةُ تعريفِ `transition_booking` من 20261215130000 و`reschedule_booking`
--   و`move_sync_resource_claims` و`book_offering` من 20261220120000. عمودُ `hold_expires_at` يبقى (إضافيٌّ لا يضرّ)،
--   وصفوفُ `expired` تبقى سجلًّا تاريخيًّا؛ لا تُعادُ إلى `requested` (مضى وقتُها).
--
-- الحالة: منفَّذ فعليًّا، 2026-12-14.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `transition_booking` · `reschedule_booking` · `book_offering` · `create_booking`
--   · `apps/workers/src/jobs/expire-booking-holds.ts`.
-- ============================================================================

alter table bookings add column if not exists hold_expires_at timestamptz;
comment on column bookings.hold_expires_at is
  'WR-97: نهايةُ مهلةِ الطلبِ المعلَّق (requested). بعدَها يُختَمُ expired ويُحرَّرُ الموردُ. افتراضيًّا starts_at.';

-- (١) الحكمُ الواحد: هل انقضت مهلةُ هذا الطلب؟ ------------------------------------------
create or replace function move_booking_hold_lapsed(b bookings)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $fn$
  select b.status = 'requested' and coalesce(b.hold_expires_at, b.starts_at) <= now();
$fn$;
revoke all on function move_booking_hold_lapsed(bookings) from public, anon, authenticated;

-- (٢) مُشغِّلُ BEFORE: يضبطُ المهلةَ ويختمُ الطلباتِ الميّتةَ المتقاطعةَ على resource_ref -----
create or replace function move_bookings_hold_before()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  if new.status = 'requested' then
    if tg_op = 'INSERT' or new.hold_expires_at is null then
      new.hold_expires_at := least(coalesce(new.hold_expires_at, new.starts_at), new.starts_at);
    elsif new.starts_at is distinct from old.starts_at then
      new.hold_expires_at := least(new.hold_expires_at, new.starts_at);
    end if;
  end if;
  if new.status in ('requested', 'confirmed')
     and (tg_op = 'INSERT' or new.status is distinct from old.status
          or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
          or new.resource_ref is distinct from old.resource_ref) then
    -- ترتيبُ الأقفال: أقفالُ الموارد الاستشاريّة (بترتيبِ المعرّف، كما في move_sync_resource_claims)
    -- تُؤخَذُ قبلَ قفلِ صفوفِ الطلباتِ الميّتة. لولا ذلك تقفلُ معاملةٌ صفَّ الطلبِ الميّتِ هنا ثمّ
    -- تنتظرُ قفلَ الموردِ في المُشغِّلِ اللاحق، بينما تحملُه أخرى وتنتظرُ الصفَّ نفسَه: جمودٌ (40P01)
    -- رُصِدَ في CI وأُعيدَ إنتاجُه محليًّا. الأقفالُ الاستشاريّةُ للمعاملةِ قابلةٌ لإعادةِ الدخول.
    if new.offering_id is not null then
      perform pg_advisory_xact_lock(hashtextextended('wr96.resource:' || m.id::text, 0))
         from move_offering_resources l
         join move_resources m on m.id = l.resource_id
        where l.offering_id = new.offering_id and m.status = 'active'
        order by m.id;
    end if;
    update bookings b
       set status = 'expired', updated_at = now()
     where b.city_id = new.city_id
       and b.resource_ref = new.resource_ref
       and b.status = 'requested'
       and b.id <> new.id
       and move_booking_hold_lapsed(b)
       and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(new.starts_at, new.ends_at, '[)');
  end if;
  return new;
end;
$fn$;
revoke all on function move_bookings_hold_before() from public, anon, authenticated;

drop trigger if exists bookings_set_hold_and_expire_lapsed on bookings;
create trigger bookings_set_hold_and_expire_lapsed
  before insert or update of status, starts_at, ends_at, resource_ref on bookings
  for each row execute function move_bookings_hold_before();

-- (٣) الإشغالُ على الموردِ الحقيقيّ يختمُ الطلباتِ الميّتةَ قبلَ الإدراج ---------------------
create or replace function move_sync_resource_claims()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  r record;
begin
  delete from move_resource_claims where booking_id = new.id;
  if new.status not in ('requested', 'confirmed') or new.offering_id is null then
    return null;
  end if;
  for r in
    select m.id, m.turnaround_minutes
      from move_offering_resources l
      join move_resources m on m.id = l.resource_id
     where l.offering_id = new.offering_id and m.status = 'active'
     order by m.id
  loop
    perform pg_advisory_xact_lock(hashtextextended('wr96.resource:' || r.id::text, 0));
    -- WR-97: طلباتٌ معلَّقةٌ انقضت مهلتُها وتُشغِلُ هذا الموردَ في الفترةِ نفسِها تُختَمُ `expired`
    -- قبلَ الإدراج، فلا يحجبُ طلبٌ ميّتٌ حجزًا حيًّا في انتظارِ الكانس. التحديثُ يقفلُ صفوفَها،
    -- فطلبٌ يُؤكَّدُ الآنَ في معاملةٍ أخرى يُنتظَرُ ثمّ يُعادُ تقييمُ شرطِه (لم يَعُدْ requested).
    update bookings b
       set status = 'expired', updated_at = now()
     where b.status = 'requested'
       and b.id <> new.id
       and move_booking_hold_lapsed(b)
       and b.id in (
         select c.booking_id from move_resource_claims c
          where c.resource_id = r.id
            and c.claim_range && tstzrange(new.starts_at,
                  new.ends_at + make_interval(mins => r.turnaround_minutes), '[)'));
    insert into move_resource_claims (booking_id, resource_id, city_id, claim_range)
    values (new.id, r.id, new.city_id,
            tstzrange(new.starts_at, new.ends_at + make_interval(mins => r.turnaround_minutes), '[)'));
  end loop;
  return null;
end;
$fn$;

revoke all on function move_sync_resource_claims() from public, anon, authenticated;

-- (٤) الانتقالُ وإعادةُ الجدولة: لا تأكيدَ لطلبٍ انقضت مهلتُه -------------------------------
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

  -- WR-97: طلبٌ معلَّقٌ انقضت مهلتُه لا يُؤكَّدُ ولا يُرفَضُ ولا يُلغى — يُختَمُ `expired` هنا
  -- تحتَ قفلِ الصفّ، فلا سباقَ بينَ التأكيدِ والكنس (كلاهما يقفلُ الصفَّ نفسَه).
  if v_booking.status = 'expired' then
    return jsonb_build_object('ok', false, 'error', 'HOLD_EXPIRED');
  end if;
  if v_booking.status = 'requested' and move_booking_hold_lapsed(v_booking) then
    update bookings set status = 'expired', updated_at = now()
     where id = p_booking_id
    returning * into v_booking;
    return jsonb_build_object('ok', false, 'error', 'HOLD_EXPIRED');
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

create or replace function reschedule_booking(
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
  v_old        bookings;
  v_new        bookings;
  v_offering   service_offerings;
  v_kind       service_kinds;
  v_result     jsonb;
  v_error      text;
  v_constraint text;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_IDEMPOTENCY_KEY');
  end if;

  select * into v_old from bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;

  select * into v_new from bookings where idempotency_key = btrim(p_idempotency_key);
  if found then
    if v_new.rebooked_from is distinct from p_booking_id
       or v_new.starts_at <> p_starts_at or v_new.ends_at <> p_ends_at then
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
    end if;
    return jsonb_build_object('ok', true, 'created', false,
      'booking', booking_record_json(v_new) || jsonb_build_object(
        'offering_id', v_new.offering_id, 'rebooked_from', v_new.rebooked_from));
  end if;

  if v_old.status = 'expired' then
    return jsonb_build_object('ok', false, 'error', 'HOLD_EXPIRED');
  end if;
  -- WR-97: لا يُعادُ جدولةُ طلبٍ معلَّقٍ انقضت مهلتُه؛ يُختَمُ `expired` تحتَ قفلِ الصفّ.
  if v_old.status = 'requested' and move_booking_hold_lapsed(v_old) then
    update bookings set status = 'expired', updated_at = now() where id = v_old.id;
    return jsonb_build_object('ok', false, 'error', 'HOLD_EXPIRED');
  end if;
  if v_old.status not in ('requested', 'confirmed') then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;
  if v_old.offering_id is not null then
    select * into v_offering from service_offerings where id = v_old.offering_id for share;
    select * into v_kind from service_kinds
     where city_id = v_offering.city_id and code = v_offering.kind_code for share;
    if v_offering.status <> 'published' or not v_kind.is_active or not v_kind.bookable then
      return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_BOOKABLE');
    end if;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('wr90.booking:' || v_old.city_id::text || ':' || v_old.resource_ref, 0)
  );

  begin
    -- الإلغاءُ يُحرِّرُ إشغالاتِ القديم (المُشغِّل)، فإعادةُ الجدولةِ داخلَ فترةٍ تتقاطعُ مع
    -- فترتِه القديمةِ مسموحة؛ وتعارضُ الجديدِ مع موردٍ آخرَ يُرجِعُ الإلغاءَ أيضًا.
    update bookings set status = 'cancelled', updated_at = now() where id = v_old.id;
    v_result := create_booking(v_old.city_id, v_old.resource_ref,
                               p_starts_at, p_ends_at, p_idempotency_key);
    if not coalesce((v_result ->> 'ok')::boolean, false) then
      v_error := coalesce(v_result ->> 'error', 'STORE_ERROR');
      raise exception using errcode = 'WR901', message = v_error;
    end if;
    update bookings
       set rebooked_from = v_old.id, offering_id = v_old.offering_id
     where id = (v_result #>> '{booking,id}')::uuid
    returning * into v_new;
  exception
    when sqlstate 'WR901' then
      return jsonb_build_object('ok', false, 'error', v_error);
    when exclusion_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'move_resource_claims_no_overlap' then
        return jsonb_build_object('ok', false, 'error', 'RESOURCE_CONFLICT');
      end if;
      raise;
  end;

  return jsonb_build_object('ok', true, 'created', true,
    'booking', booking_record_json(v_new) || jsonb_build_object(
      'offering_id', v_new.offering_id, 'rebooked_from', v_new.rebooked_from),
    'previous', booking_record_json((select b from bookings b where b.id = v_old.id)));
end;
$fn$;

revoke all on function reschedule_booking(uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;

-- (٥) ترتيبُ الأقفالِ في `book_offering` (يمنعُ جمودًا بينَ حجزَين متزامنَين على موردٍ واحد) ---
create or replace function book_offering(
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
  v_offering   service_offerings;
  v_kind       service_kinds;
  v_result     jsonb;
  v_booking    bookings;
  v_constraint text;
begin
  select * into v_offering from service_offerings where id = p_offering_id for share;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  select * into v_kind from service_kinds
   where city_id = v_offering.city_id and code = v_offering.kind_code for share;
  if v_offering.status <> 'published' or not v_kind.is_active or not v_kind.bookable then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_BOOKABLE');
  end if;

  -- WR-97 — ترتيبُ الأقفال: أقفالُ مواردِ العرضِ الاستشاريّةُ (بترتيبِ المعرّف) قبلَ أيِّ قفلِ صفّ.
  -- `create_booking` يُدرِجُ الحجزَ بلا `offering_id`، فمُشغِّلُ `BEFORE` يقفلُ صفوفَ الطلباتِ الميّتةِ
  -- على `resource_ref`، ثمّ يأخذُ `move_sync_resource_claims` قفلَ الموردِ عندَ ختمِ العرض. ومعاملةٌ
  -- أخرى عبرَ عرضٍ ثانٍ على الموردِ نفسِه تأخذُهما بالعكس: جمودٌ (40P01) رُصِدَ في CI. أخذُها هنا أوّلًا
  -- يُوحِّدُ الترتيب؛ وهي قابلةٌ لإعادةِ الدخولِ داخلَ المعاملة.
  perform pg_advisory_xact_lock(hashtextextended('wr96.resource:' || m.id::text, 0))
     from move_offering_resources l
     join move_resources m on m.id = l.resource_id
    where l.offering_id = v_offering.id and m.status = 'active'
    order by m.id;

  -- معاملةٌ فرعيّة: إن تعارضَ موردٌ حقيقيٌّ عندَ ختمِ العرضِ (المُشغِّلُ يُنشئُ الإشغال)
  -- تراجعَ إدراجُ الحجزِ نفسُه، فلا يبقى حجزٌ بلا مورد.
  begin
    v_result := create_booking(v_offering.city_id, v_offering.resource_ref,
                               p_starts_at, p_ends_at, p_idempotency_key);
    if not coalesce((v_result ->> 'ok')::boolean, false) then
      return v_result;
    end if;

    select * into v_booking from bookings where id = (v_result #>> '{booking,id}')::uuid for update;
    if (v_result ->> 'created')::boolean then
      update bookings set offering_id = v_offering.id where id = v_booking.id
      returning * into v_booking;
    elsif v_booking.offering_id is distinct from v_offering.id then
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
    end if;
  exception
    when exclusion_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'move_resource_claims_no_overlap' then
        return jsonb_build_object('ok', false, 'error', 'RESOURCE_CONFLICT');
      end if;
      raise;
  end;
  return jsonb_build_object(
    'ok', true,
    'created', (v_result ->> 'created')::boolean,
    'booking', booking_record_json(v_booking) || jsonb_build_object(
      'offering_id', v_booking.offering_id, 'rebooked_from', v_booking.rebooked_from)
  );
end;
$fn$;
revoke all on function book_offering(uuid, timestamptz, timestamptz, text) from public, anon, authenticated;

-- (٦) الكانسُ الدوريّ -------------------------------------------------------------------
create or replace function expire_booking_holds(p_limit integer default 500)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_count integer;
begin
  with due as (
    select b.id
      from bookings b
     where b.status = 'requested'
       and coalesce(b.hold_expires_at, b.starts_at) <= now()
     order by coalesce(b.hold_expires_at, b.starts_at), b.id
     limit greatest(1, least(coalesce(p_limit, 500), 5000))
     for update skip locked
  )
  update bookings b
     set status = 'expired', updated_at = now()
    from due
   where b.id = due.id and b.status = 'requested';
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'expired_bookings', v_count);
end;
$fn$;
revoke all on function expire_booking_holds(integer) from public, anon, authenticated;
comment on function expire_booking_holds(integer) is
  'WR-97: يختمُ expired لطلباتٍ معلَّقةٍ انقضت مهلتُها (skip locked) ويُحرِّرُ مواردَها. يستدعيه عاملُ expire-booking-holds.';
