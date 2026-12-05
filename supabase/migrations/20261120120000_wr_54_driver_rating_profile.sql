-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-54 — نسبةُ رضا الركّابِ عن السائقِ بالمئة، مفصَّلةً بحسبِ موضوعِ التقييم
--   (ADR 0316). يُضيفُ:
--   ١. وسماً سادساً إلى مُعجَمِ التقييم: `vehicle_condition` («حالةُ السيارة» — مكيّفٌ خربان،
--      عطلٌ ظاهر). كانَ المُعجَمُ لا يفرّقُ بينَ «السيارةِ متّسخة» و«السيارةِ معطوبة»، ولا يملكُ
--      الراكبُ طريقاً لقولِ الثانية إلّا الملاحظةَ الحرّة.
--   ٢. `driver_rating_profile(ratee_user_id)`: آخرُ 200 تقييمٍ غيرِ مُعلَّمٍ من الركّاب —
--      نسبةُ الرضا الكلّيّة ونسبةُ كلِّ وسم. والنسبةُ `(نجوم − 1) ÷ 4 × 100`: خمسُ نجومٍ 100%،
--      ونجمةٌ واحدةٌ 0% — فيصيرُ حدّا الخطرِ (40% · 20%) معنىً لا مصادفة.
--   ٣. `active_ride_snapshot` يحملُ `rating_profile` في كتلةِ السائق — وما سواه حرفاً كما كان.
-- الحالة: منفَّذ فعلياً — 2026-11-20.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/transport/active-ride-store.ts` ·
--   `packages/application/transport/submit-ride-rating.ts` (عبرَ `submit_rating_with_tags`).
--
-- ## التوافق (لا يكسرُ الإصدارَ السابق)
--   - المُعجَمُ يتّسعُ ولا يضيق: كلُّ صفٍّ قائمٍ يبقى صالحاً تحتَ القيدِ نفسِه.
--   - `rating_profile` مفتاحٌ زائدٌ في الكتلة؛ القارئُ القديمُ يتجاهلُه.
--   - لا عمودَ ولا فهرسَ جديد: القراءةُ على `ratings_ratee_idx` القائم.
-- ============================================================================

-- (١) مُعجَمُ الوسومِ — يتّسعُ بوسمٍ واحد.
create or replace function public.rating_tags_are_valid(p_tags text[])
returns boolean
language sql
immutable
security invoker
set search_path = public
as $fn$
  select p_tags is null
      or (
        cardinality(p_tags) between 1 and 3
        -- المُعجَمُ حرفاً، ويُقابَلُ بنظيرِه في `packages/domain/transport/ride-summary.ts`
        -- بحاجزٍ ساكن (`scripts/lib/ride-summary-contract.ts`).
        and p_tags <@ array[
          'cleanliness',
          'politeness',
          'route_adherence',
          'punctuality',
          'driving_safety',
          'vehicle_condition'
        ]::text[]
        and cardinality(p_tags) = (select count(distinct t) from unnest(p_tags) as t)
      )
$fn$;

comment on function public.rating_tags_are_valid(text[]) is
  'F2-07 + WR-54: حكمُ مُعجَمِ وسومِ التقييمِ — عددٌ محصورٌ ولا وسمَ مجهولاً ولا تكرارَ.';

-- (٢) كاتبُ التقييم — الجسمُ نفسُه حرفاً (`WR-31`)، والمُعجَمُ وحدَه يتّسع.
create or replace function public.submit_rating_with_tags(
  p_order_id uuid,
  p_rater_telegram_id bigint,
  p_stars smallint,
  p_comment text default null::text,
  p_tags text[] default null::text[]
) returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_order     orders%rowtype;
  v_rater     users%rowtype;
  v_driver    drivers%rowtype;
  v_rider     riders%rowtype;
  v_driver_u  users%rowtype;
  v_rider_u   users%rowtype;
  v_direction rating_direction;
  v_ratee     uuid;
  v_window    numeric;
  v_now       timestamptz := now();
  v_rating_id uuid;
  v_rated_at  timestamptz;
  v_tags      text[] := nullif(p_tags, '{}'::text[]);
begin
  if p_stars is null or p_stars < 1 or p_stars > 5 then
    return jsonb_build_object('ok', false, 'error', 'STARS_OUT_OF_RANGE');
  end if;

  -- الوسومُ تُحكَمُ **قبلَ أيِّ قراءةٍ**: رفضُ مُدخلٍ لا يحتاجُ صفّاً.
  if v_tags is not null then
    if cardinality(v_tags) > 3 then
      return jsonb_build_object('ok', false, 'error', 'TOO_MANY_RATING_TAGS');
    end if;
    if cardinality(v_tags) <> (select count(distinct t) from unnest(v_tags) as t) then
      return jsonb_build_object('ok', false, 'error', 'DUPLICATE_RATING_TAG');
    end if;
    if not (v_tags <@ array[
      'cleanliness', 'politeness', 'route_adherence', 'punctuality', 'driving_safety',
      'vehicle_condition'
    ]::text[]) then
      -- الوسمُ المجهولُ **يُرَدُّ** ولا يُخزَّنُ صامتاً ولا يُحذَفُ من المصفوفةِ:
      -- حذفُه يجعلُ الراكبَ يظنُّ أنَّ رأيَه سُجِّلَ وقد أُسقِطَ.
      return jsonb_build_object('ok', false, 'error', 'UNKNOWN_RATING_TAG');
    end if;
  end if;

  select * into v_rater from users where telegram_id = p_rater_telegram_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'RATER_NOT_FOUND');
  end if;

  select * into v_order from orders where id = p_order_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  end if;

  select * into v_driver from drivers where id = v_order.assigned_driver_id;
  select * into v_driver_u from users where id = v_driver.user_id;
  select * into v_rider from riders where id = v_order.rider_id;
  select * into v_rider_u from users where id = v_rider.user_id;

  -- الاتجاه يُستنتج من هوية المُقيِّم لا يُمرَّر من الخارج: من ليس طرفاً في الرحلة لا يقيّمها
  if v_rater.id = v_rider_u.id then
    v_direction := 'rider_to_driver';
    v_ratee := v_driver_u.id;
  elsif v_rater.id = v_driver_u.id then
    v_direction := 'driver_to_rider';
    v_ratee := v_rider_u.id;
  else
    return jsonb_build_object('ok', false, 'error', 'RATER_NOT_PARTY_TO_ORDER');
  end if;

  -- (WR-31) الرحلةُ تُقيَّمُ مكتملةً، إلا القطعَ: فالسائقُ وحدَهُ يُقيِّمُ راكبًا
  -- قطعَ عليهِ الرحلةَ. والراكبُ لا يُقيِّمُ ما لم يُكمَل — بابُهُ الإكمالُ.
  if v_order.status = 'completed' then
    v_rated_at := v_order.completed_at;
  elsif v_order.status = 'cancelled' and v_direction = 'driver_to_rider' then
    v_rated_at := v_order.updated_at;
  else
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_COMPLETED');
  end if;

  -- بلا رقم مرمَّز: get_setting_number تُطلق MISSING_SETTING عند غياب الصفّ،
  -- فإعدادٌ غائب خطأ تشغيليّ يُعلَن، لا سياسةٌ تُخترع في القاعدة.
  v_window := get_setting_number(v_order.city_id, 'rating_prompt_window_hours');
  if v_rated_at + make_interval(hours => v_window::integer) < v_now then
    return jsonb_build_object('ok', false, 'error', 'RATING_WINDOW_CLOSED');
  end if;

  begin
    insert into ratings (city_id, order_id, direction, rater_user_id, ratee_user_id,
                         stars, comment, tags)
    values (v_order.city_id, p_order_id, v_direction, v_rater.id, v_ratee,
            p_stars, nullif(btrim(coalesce(p_comment, '')), ''), v_tags)
    returning id into v_rating_id;
  exception when unique_violation then
    -- القيد الفريد هو الحكم، لا فحص سابق في التطبيق: لا سباق ولا تقييم مكرَّر
    return jsonb_build_object('ok', false, 'error', 'ALREADY_RATED');
  end;

  -- التحديث فوري ليُثمر التقييم في المطابقة التالية مباشرة، والمهمة الدورية
  -- تعيد الحساب من المصدر لتصحّح أي انحراف تراكمي. القفل داخل الدالّة المشتركة.
  perform recompute_ratee_averages(v_ratee, v_direction);

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (v_order.city_id, v_rater.id, 'rating.submitted', 'rating', v_rating_id,
          jsonb_build_object('order_id', p_order_id, 'direction', v_direction,
                             'order_status', v_order.status, 'stars', p_stars,
                             'ratee_user_id', v_ratee,
                             'tags', to_jsonb(coalesce(v_tags, array[]::text[]))));

  return jsonb_build_object('ok', true, 'rating_id', v_rating_id,
                            'direction', v_direction, 'stars', p_stars,
                            'order_status', v_order.status,
                            'tags', to_jsonb(coalesce(v_tags, array[]::text[])));
end;
$function$;

comment on function public.submit_rating_with_tags(uuid, bigint, smallint, text, text[]) is
  'F2-07 + WR-31 + WR-54: مصدرُ حقيقةِ التقييمِ — نجومٌ وملاحظةٌ ووسومٌ من مُعجَمٍ محصورٍ (ومنه «حالةُ السيارة»). والرحلةُ المقطوعةُ يُقيِّمُها السائقُ وحدَه (نافذتُها من لحظةِ القطعِ).';

revoke execute on function submit_rating_with_tags(uuid, bigint, smallint, text, text[]) from public, anon, authenticated;
grant execute on function submit_rating_with_tags(uuid, bigint, smallint, text, text[]) to service_role;

-- (٣) ملفُّ رضا الركّابِ عن السائق.
--   ــ تقييماتُ الركّابِ وحدَها (`rider_to_driver`) وغيرُ المُعلَّمةِ (`is_flagged`).
--   ــ آخرُ 200: السمعةُ تتحسّنُ إن تحسّنَ السلوك، ولا يُحمَلُ خطأٌ قديمٌ إلى الأبد.
--   ــ الوسمُ يُحسَبُ بنجومِ تقييمِه: «الأدب» معَ نجمتَين شكوى، ومعَ خمسٍ ثناء.
--   ــ لا لونَ ههنا: القاعدةُ تُعطي أعداداً، والعرضُ يقرّرُ الدلالةَ (`driver-rating-profile.ts`).
create or replace function public.driver_rating_profile(p_ratee_user_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $fn$
  with recent as (
    select r.stars, r.tags
      from ratings r
     where r.ratee_user_id = p_ratee_user_id
       and r.direction = 'rider_to_driver'
       and r.is_flagged = false
     order by r.created_at desc
     limit 200
  ),
  tagged as (
    select t as tag, recent.stars
      from recent, unnest(coalesce(recent.tags, array[]::text[])) as t
  ),
  per_tag as (
    select tag,
           count(*)::integer as n,
           round(avg((stars - 1)::numeric / 4) * 100)::integer as percent
      from tagged
     group by tag
  )
  select case
    when p_ratee_user_id is null then null
    else jsonb_build_object(
      'count', (select count(*)::integer from recent),
      'percent', (select round(avg((stars - 1)::numeric / 4) * 100)::integer from recent),
      'categories', coalesce(
        (select jsonb_agg(
                  jsonb_build_object('tag', tag, 'count', n, 'percent', percent)
                  order by tag)
           from per_tag),
        '[]'::jsonb
      )
    )
  end
$fn$;

comment on function public.driver_rating_profile(uuid) is
  'WR-54: نسبةُ رضا الركّابِ عن السائقِ (آخرُ 200 تقييمٍ غيرِ مُعلَّم) كلّيّاً وبحسبِ الوسم — (نجوم−1)÷4×100.';

revoke execute on function driver_rating_profile(uuid) from public, anon, authenticated;
grant execute on function driver_rating_profile(uuid) to service_role;

-- (٤) لقطةُ الرحلةِ النشطة — كما في `20260916040000_f2_06_arrived_phase.sql` حرفاً،
--   وزيادةُ `rating_profile` في كتلةِ السائق.
create or replace function active_ride_snapshot(
  p_telegram_id bigint,
  p_order_id    uuid
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $fn$
declare
  v_user_id  uuid;
  v_rider_id uuid;
  v_order    record;
  v_driver_id      uuid;
  v_vehicle_type   text;
  v_plate_number   text;
  v_rating_average numeric;
  v_rating_count   integer;
  v_driver_lat     double precision;
  v_driver_lng     double precision;
  v_position_age   integer;
  v_full_name      text;
  v_driver_name    text;
  v_driver_user_id uuid;
begin
  if p_order_id is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_ORDER_ID');
  end if;

  select u.id into v_user_id from users u where u.telegram_id = p_telegram_id;

  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'USER_NOT_FOUND');
  end if;

  select r.id into v_rider_id from riders r where r.user_id = v_user_id;

  if v_rider_id is null then
    return jsonb_build_object('ok', false, 'error', 'RIDER_NOT_REGISTERED');
  end if;

  select o.id,
         o.status,
         o.service,
         o.assigned_driver_id,
         o.pickup_label,
         o.dropoff_label,
         st_y(o.pickup::geometry)  as pickup_lat,
         st_x(o.pickup::geometry)  as pickup_lng,
         st_y(o.dropoff::geometry) as dropoff_lat,
         st_x(o.dropoff::geometry) as dropoff_lng,
         o.created_at,
         o.matched_at,
         o.started_at,
         o.arrived_at,
         o.completed_at
    into v_order
  from orders o
  where o.id = p_order_id and o.rider_id = v_rider_id;

  if v_order.id is null then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  end if;

  if v_order.assigned_driver_id is not null
     and v_order.status in ('matched', 'in_progress') then
    select d.id,
           d.vehicle_type,
           d.plate_number,
           d.rating_average,
           coalesce(d.rating_count, 0),
           st_y(d.last_location::geometry),
           st_x(d.last_location::geometry),
           case
             when d.last_location_at is null then null
             else greatest(0, floor(extract(epoch from (now() - d.last_location_at)))::integer)
           end,
           u.full_name,
           d.user_id
      into v_driver_id,
           v_vehicle_type,
           v_plate_number,
           v_rating_average,
           v_rating_count,
           v_driver_lat,
           v_driver_lng,
           v_position_age,
           v_full_name,
           v_driver_user_id
    from drivers d
    join users u on u.id = d.user_id
    where d.id = v_order.assigned_driver_id;

    v_driver_name := nullif(split_part(coalesce(trim(v_full_name), ''), ' ', 1), '');
  end if;

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'status', v_order.status,
    'service', v_order.service,
    'pickup', jsonb_build_object(
      'lat', v_order.pickup_lat, 'lng', v_order.pickup_lng, 'label', v_order.pickup_label
    ),
    'dropoff', case
      when v_order.dropoff_lat is null then null
      else jsonb_build_object(
        'lat', v_order.dropoff_lat, 'lng', v_order.dropoff_lng, 'label', v_order.dropoff_label
      )
    end,
    'created_at', v_order.created_at,
    'matched_at', v_order.matched_at,
    'started_at', v_order.started_at,
    'arrived_at', v_order.arrived_at,
    'completed_at', v_order.completed_at,
    'driver', case
      when v_driver_id is null then null
      else jsonb_build_object(
        'first_name', v_driver_name,
        'vehicle_type', v_vehicle_type,
        'plate_number', v_plate_number,
        'rating_average', v_rating_average,
        'rating_count', coalesce(v_rating_count, 0),
        -- `WR-54` — نسبةُ الرضا وتفصيلُها بحسبِ الوسم (`driver_rating_profile`).
        'rating_profile', driver_rating_profile(v_driver_user_id),
        'position', case
          when v_driver_lat is null then null
          else jsonb_build_object(
            'lat', v_driver_lat,
            'lng', v_driver_lng,
            'age_seconds', v_position_age
          )
        end
      )
    end
  );
end;
$fn$;

comment on function active_ride_snapshot(bigint, uuid) is
  'لقطةُ الرحلةِ النشطةِ للمالكِ وحدَه في استفسارٍ واحدٍ: الحالةُ والخدمةُ '
  'وطرفا الرحلةِ وأختامُ الأطوارِ (بما فيها «وصلَ السائقُ» `arrived_at`)، '
  'وبطاقةُ السائقِ المُسنَدِ متى كانَ matched أو in_progress وحدَه (ومعها نسبةُ رضاه WR-54)، وموقعُه '
  'مقروناً بعُمرِه بالثواني (BUG-001 قائمٌ فالنقطةُ بلا عُمرٍ شاهدٌ كاذبٌ). '
  'ولا هاتفَ ولا أجرةَ ولا عقوبةَ إلغاءٍ ولا رمزَ مشاركةٍ. وغيرُ المالكِ '
  'يُرَدُّ ORDER_NOT_FOUND لا FORBIDDEN.';

revoke execute on function active_ride_snapshot(bigint, uuid) from public, anon, authenticated;
