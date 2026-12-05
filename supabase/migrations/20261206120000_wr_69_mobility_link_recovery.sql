-- migration-phase: expand
-- ============================================================================
-- الغرض: `WR-69` (ADR 0331) — استردادُ ربطِ طلبِ بديلِ Wasla Move باليومِ بعدَ إغلاقِ التطبيق.
--
-- السياقُ المعلَّقُ لا يعيشُ في ذاكرةِ الواجهةِ بل في القاعدة: يومٌ `HANDED_OFF_TO_MOVE` بلا
-- `move_order_id`. وهذه الهجرةُ تعيدُ تعريفَ `mobility_command` حرفًا عن `20261205120000` وتغيّرُ فرعَ
-- الربطِ وحدَه:
--   ١) أمرٌ جديدٌ `day.recover_move_order` للمالكِ وحدَه: يومٌ مربوطٌ ⇒ `linked` بالطلبِ نفسِه بلا
--      كتابة؛ مرشَّحٌ واحدٌ (طلبُه بعدَ الاعتذار، غيرُ ملغًى ولا فاشل، غيرُ مربوطٍ بيومٍ آخر) ⇒ يُربَط؛
--      أكثرُ من واحدٍ ⇒ `choose` بقائمةٍ (خمسةٌ على الأكثر) ولا تخمين؛ لا شيء ⇒ `NO_MOVE_ORDER`.
--      ولا يُنشئُ طلبًا أبدًا — لا `insert` على `orders` في الدالّةِ كلِّها.
--   ٢) `day.link_move_order` يرفضُ طلبًا مربوطًا بيومٍ آخرَ (`ORDER_ALREADY_LINKED`) والملغى والفاشل،
--      والفهرسُ الفريدُ `20261206120100` يحسمُ سباقَ يومينِ على طلبٍ واحد.
--   ٣) ردُّ النجاحِ في الفرعينِ يحملُ `outcome` و`order_id`، والعميلُ السابقُ يقرأُ `ok` وحدَه.
-- لا جدولَ ولا عمودَ ولا صلاحيّةَ جديدة، و`No Block Oracle` كما هو (الغريبُ `DAY_NOT_FOUND`، وطلبُ
-- غيري `ORDER_NOT_FOUND` كالمعدوم).
--
-- التراجع: بالشيفرةِ وحدَها — إعادةُ تطبيقِ تعريفِ `20261205120000` يرجعُ السلوكَ السابقَ بلا فقدِ
--   بيانات؛ والعميلُ الجديدُ يرى `INVALID` لأمرِ الاستردادِ فيعرضُه عطلًا ويبقى اليومُ كما هو.
-- الحالة: منفّذ فعلياً — 2026-12-01.
-- ينتمي إلى: supabase/migrations
-- ============================================================================

create or replace function mobility_command(p_viewer uuid, p_command text, p_args jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_me users%rowtype;
  v_routine mobility_routines%rowtype;
  v_day mobility_routine_days%rowtype;
  v_circle circles%rowtype;
  v_id uuid;
  v_driver uuid;
  v_target uuid;
  v_count integer;
  v_weekdays smallint;
  v_time time;
  v_minutes smallint;
  v_reason text;
  v_item jsonb;
begin
  select * into v_me from users where id = p_viewer for update;
  if not found or v_me.erased_at is not null or v_me.is_blocked then
    return jsonb_build_object('ok', false, 'reason', 'ACTOR_UNAVAILABLE');
  end if;

  if p_args ? 'routine_id' then
    begin
      v_id := (p_args->>'routine_id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'ROUTINE_NOT_FOUND');
    end;
    select * into v_routine from mobility_routines where id = v_id for update;
    if not found or v_routine.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'ROUTINE_NOT_FOUND');
    end if;
  end if;

  if p_args ? 'day_id' then
    begin
      v_id := (p_args->>'day_id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end;
    select * into v_day from mobility_routine_days where id = v_id for update;
    if found then
      select * into v_routine from mobility_routines where id = v_day.routine_id for update;
    end if;
    if not found or v_routine.status <> 'active'
       or (v_routine.owner_user_id <> p_viewer and v_routine.driver_user_id <> p_viewer) then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
  end if;

  v_reason := nullif(btrim(coalesce(p_args->>'reason', '')), '');
  if v_reason is not null and length(v_reason) > 140 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID');
  end if;

  case p_command
  -- ── التوابعُ المُدارون ──
  when 'dependent.add' then
    if length(btrim(coalesce(p_args->>'first_name', ''))) not between 1 and 40 then
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end if;
    select count(*) into v_count from managed_dependents where guardian_user_id = p_viewer;
    if v_count >= 10 then return jsonb_build_object('ok', false, 'reason', 'DEPENDENT_LIMIT'); end if;
    insert into managed_dependents (city_id, guardian_user_id, first_name)
    values (v_me.city_id, p_viewer, btrim(p_args->>'first_name'))
    returning id into v_id;
    return jsonb_build_object('ok', true, 'dependent_id', v_id);

  when 'dependent.remove' then
    begin
      v_id := (p_args->>'dependent_id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'DEPENDENT_NOT_FOUND');
    end;
    delete from managed_dependents where id = v_id and guardian_user_id = p_viewer;
    if not found then return jsonb_build_object('ok', false, 'reason', 'DEPENDENT_NOT_FOUND'); end if;
    return jsonb_build_object('ok', true);

  -- ── الجداول ──
  when 'routine.create' then
    begin
      v_id := (p_args->>'circle_id')::uuid;
      v_weekdays := (p_args->>'weekdays')::smallint;
      v_time := (p_args->>'pickup_time')::time;
      v_minutes := coalesce((p_args->>'window_minutes')::smallint, 30);
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end;
    select * into v_circle from circles where id = v_id for update;
    if not found or v_circle.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND');
    end if;
    if v_weekdays is null or v_weekdays not between 1 and 127 or v_time is null
       or v_minutes not between 10 and 120
       or extract(epoch from v_time) / 60 + v_minutes > 1440
       or jsonb_typeof(p_args->'passengers') is distinct from 'array'
       or jsonb_array_length(p_args->'passengers') not between 1 and 6 then
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end if;
    select count(*) into v_count from mobility_routines where owner_user_id = p_viewer and status <> 'ended';
    if v_count >= 10 then return jsonb_build_object('ok', false, 'reason', 'ROUTINE_LIMIT'); end if;

    if coalesce((p_args->>'driver_self')::boolean, false) then
      v_driver := p_viewer;
    else
      v_driver := network_visible_target(p_viewer, p_args->>'driver_code');
      if v_driver is null or v_driver = p_viewer
         or network_relationship_level(p_viewer, v_driver) in ('BLOCKED', 'RESTRICTED')
         or not mobility_in_circle(v_circle.id, v_driver) then
        return jsonb_build_object('ok', false, 'reason', 'DRIVER_NOT_ELIGIBLE');
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mobility-driver:' || v_driver::text, 0));
    if mobility_driver_overlaps(v_driver, v_weekdays, v_time, v_minutes, null) then
      return jsonb_build_object('ok', false, 'reason', 'DRIVER_OVERLAP');
    end if;

    begin
      insert into mobility_routines (
        city_id, circle_id, owner_user_id, driver_user_id, label,
        pickup_lat, pickup_lng, pickup_label, dropoff_lat, dropoff_lng, dropoff_label,
        weekdays, pickup_time, window_minutes
      ) values (
        v_circle.city_id, v_circle.id, p_viewer, v_driver, btrim(p_args->>'label'),
        (p_args#>>'{pickup,lat}')::double precision, (p_args#>>'{pickup,lng}')::double precision,
        btrim(p_args#>>'{pickup,label}'),
        (p_args#>>'{dropoff,lat}')::double precision, (p_args#>>'{dropoff,lng}')::double precision,
        btrim(p_args#>>'{dropoff,label}'),
        v_weekdays, v_time, v_minutes
      ) returning * into v_routine;
    exception when check_violation or not_null_violation or invalid_text_representation then
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end;

    for v_item in select * from jsonb_array_elements(p_args->'passengers') loop
      if v_item ? 'dependent_id' then
        begin
          v_id := (v_item->>'dependent_id')::uuid;
        exception when others then
          raise exception 'MOBILITY_PASSENGER_NOT_ELIGIBLE' using errcode = 'P0001';
        end;
        if not exists (select 1 from managed_dependents where id = v_id and guardian_user_id = p_viewer) then
          raise exception 'MOBILITY_PASSENGER_NOT_ELIGIBLE' using errcode = 'P0001';
        end if;
        insert into mobility_routine_passengers (city_id, routine_id, dependent_id)
        values (v_routine.city_id, v_routine.id, v_id) on conflict do nothing;
      else
        if coalesce((v_item->>'self')::boolean, false) then
          v_target := p_viewer;
        else
          v_target := network_visible_target(p_viewer, v_item->>'wasla_code');
          if v_target is null or not mobility_in_circle(v_routine.circle_id, v_target)
             or network_relationship_level(p_viewer, v_target) in ('BLOCKED', 'RESTRICTED') then
            raise exception 'MOBILITY_PASSENGER_NOT_ELIGIBLE' using errcode = 'P0001';
          end if;
        end if;
        if v_target = v_driver or mobility_blocked_between(v_driver, v_target) then
          raise exception 'MOBILITY_PASSENGER_NOT_ELIGIBLE' using errcode = 'P0001';
        end if;
        insert into mobility_routine_passengers (city_id, routine_id, passenger_user_id)
        values (v_routine.city_id, v_routine.id, v_target) on conflict do nothing;
      end if;
    end loop;
    return jsonb_build_object('ok', true, 'routine_id', v_routine.id);

  when 'routine.pause', 'routine.resume', 'routine.end' then
    if v_routine.id is null or v_routine.status = 'ended' then
      return jsonb_build_object('ok', false, 'reason', 'ROUTINE_NOT_FOUND');
    end if;
    if p_command = 'routine.resume' then
      if not mobility_in_circle(v_routine.circle_id, v_routine.driver_user_id) then
        return jsonb_build_object('ok', false, 'reason', 'DRIVER_NOT_ELIGIBLE');
      end if;
      perform pg_advisory_xact_lock(hashtextextended('mobility-driver:' || v_routine.driver_user_id::text, 0));
      if mobility_driver_overlaps(v_routine.driver_user_id, v_routine.weekdays, v_routine.pickup_time,
                                  v_routine.window_minutes, v_routine.id) then
        return jsonb_build_object('ok', false, 'reason', 'DRIVER_OVERLAP');
      end if;
    end if;
    update mobility_routines
       set status = case p_command when 'routine.pause' then 'paused' when 'routine.resume' then 'active' else 'ended' end,
           ended_reason = case when p_command = 'routine.end' then 'OWNER' end,
           updated_at = now()
     where id = v_routine.id;
    return jsonb_build_object('ok', true);

  -- ── مشاهدةُ الحالة ──
  when 'viewer.grant', 'viewer.revoke' then
    if v_routine.id is null or v_routine.status = 'ended' then
      return jsonb_build_object('ok', false, 'reason', 'ROUTINE_NOT_FOUND');
    end if;
    v_target := network_visible_target(p_viewer, p_args->>'wasla_code');
    if v_target is null or v_target = p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
    end if;
    if p_command = 'viewer.grant' then
      if not mobility_in_circle(v_routine.circle_id, v_target)
         or network_relationship_level(p_viewer, v_target) in ('BLOCKED', 'RESTRICTED')
         or mobility_blocked_between(v_routine.driver_user_id, v_target) then
        return jsonb_build_object('ok', false, 'reason', 'NOT_ELIGIBLE');
      end if;
      select count(*) into v_count from trip_status_viewers where routine_id = v_routine.id;
      if v_count >= 5 then return jsonb_build_object('ok', false, 'reason', 'VIEWER_LIMIT'); end if;
      insert into trip_status_viewers (city_id, routine_id, viewer_user_id)
      values (v_routine.city_id, v_routine.id, v_target) on conflict do nothing;
      if not found then return jsonb_build_object('ok', true); end if;
      insert into circle_consent_log (city_id, circle_id, actor_user_id, subject_user_id, action)
      values (v_routine.city_id, v_routine.circle_id, p_viewer, v_target, 'mobility.viewer_grant');
    else
      delete from trip_status_viewers where routine_id = v_routine.id and viewer_user_id = v_target;
      if not found then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
      insert into circle_consent_log (city_id, circle_id, actor_user_id, subject_user_id, action)
      values (v_routine.city_id, v_routine.circle_id, p_viewer, v_target, 'mobility.viewer_revoke');
    end if;
    return jsonb_build_object('ok', true);

  -- ── اليومُ الواحد ──
  when 'day.checkin' then
    if v_day.id is null or v_routine.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
    if v_day.state <> 'CHECKIN_OPEN' or jsonb_typeof(p_args->'present') is distinct from 'boolean' then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    update mobility_routine_days
       set present = (p_args->>'present')::boolean,
           state = case when (p_args->>'present')::boolean then 'CHECKIN_OPEN' else 'SKIPPED' end,
           updated_at = now()
     where id = v_day.id;
    return jsonb_build_object('ok', true);

  when 'day.confirm' then
    if v_day.id is null or v_routine.driver_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
    if v_day.state <> 'CHECKIN_OPEN' or v_day.present is distinct from true or now() >= v_day.window_end then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mobility-driver:' || p_viewer::text, 0));
    if exists (
      select 1 from mobility_routine_days d join mobility_routines r on r.id = d.routine_id
       where r.driver_user_id = p_viewer and d.id <> v_day.id and d.state = 'DRIVER_CONFIRMED'
         and d.window_start < v_day.window_end and v_day.window_start < d.window_end
    ) then
      return jsonb_build_object('ok', false, 'reason', 'DRIVER_OVERLAP');
    end if;
    update mobility_routine_days set state = 'DRIVER_CONFIRMED', updated_at = now() where id = v_day.id;
    return jsonb_build_object('ok', true);

  when 'day.apologize' then
    if v_day.id is null or v_routine.driver_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
    if v_day.state not in ('CHECKIN_OPEN', 'DRIVER_CONFIRMED') or v_reason is null then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    update mobility_routine_days
       set state = 'HANDED_OFF_TO_MOVE', reason = v_reason, updated_at = now()
     where id = v_day.id;
    return jsonb_build_object('ok', true);

  when 'day.link_move_order', 'day.recover_move_order' then
    if v_day.id is null or v_routine.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
    if p_command = 'day.recover_move_order' then
      -- `WR-69`: الاسترداد — السياقُ المعلَّقُ هو اليومُ نفسُه في القاعدة (`HANDED_OFF_TO_MOVE` بلا طلب)،
      -- لا حالةٌ في ذاكرةِ الواجهة. يومٌ مربوطٌ ⇒ نجاحٌ بالطلبِ نفسِه بلا كتابة (متساوي القوّة).
      if v_day.move_order_id is not null then
        return jsonb_build_object('ok', true, 'outcome', 'linked', 'order_id', v_day.move_order_id);
      end if;
      if v_day.state <> 'HANDED_OFF_TO_MOVE' then
        return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
      end if;
      -- المرشَّحُ: طلبٌ للمالكِ أُنشئَ بعدَ الاعتذار، غيرُ ملغًى ولا فاشل، وغيرُ مربوطٍ بيومٍ آخر.
      -- لا تخمين: مرشَّحٌ واحدٌ يُربَط، وأكثرُ من واحدٍ يُعادُ للاختيارِ الصريح، ولا شيءَ ⇒ رفضٌ صريح.
      select count(*), (array_agg(o.id order by o.created_at desc))[1],
             coalesce(jsonb_agg(jsonb_build_object(
               'order_id', o.id, 'created_at', o.created_at, 'status', o.status,
               'dropoff_label', o.dropoff_label
             ) order by o.created_at desc) filter (where o.rn <= 5), '[]'::jsonb)
        into v_count, v_id, v_item
        from (
          select o.*, row_number() over (order by o.created_at desc) as rn
            from orders o join riders rd on rd.id = o.rider_id
           where rd.user_id = p_viewer
             and o.created_at >= v_day.updated_at - interval '5 minutes'
             and o.status not in ('cancelled', 'failed')
             and not exists (select 1 from mobility_routine_days x where x.move_order_id = o.id)
        ) o;
      if v_count = 0 then
        return jsonb_build_object('ok', false, 'reason', 'NO_MOVE_ORDER');
      end if;
      if v_count > 1 then
        return jsonb_build_object('ok', true, 'outcome', 'choose', 'candidates', v_item);
      end if;
    else
      begin
        v_id := (p_args->>'order_id')::uuid;
      exception when others then
        return jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
      end;
      -- `WR-68`: إعادةُ الطلبِ نفسِه بعدَ ضياعِ الردِّ نجاحٌ بلا كتابة (متساوي القوّة) — في أيِّ حالةٍ
      -- لاحقةٍ لليوم، لأنَّ الربطَ ثابتٌ لا يتغيّرُ بعدَ تثبيتِه. وطلبٌ آخرُ لا يستبدلُه.
      if v_day.move_order_id is not null and v_day.move_order_id = v_id then
        return jsonb_build_object('ok', true, 'outcome', 'linked', 'order_id', v_id);
      end if;
      if v_day.state <> 'HANDED_OFF_TO_MOVE' or v_day.move_order_id is not null then
        return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
      end if;
      -- الملكيّةُ أوّلًا (طلبُ غيري ⇒ `ORDER_NOT_FOUND` كالمعدوم — ضدَّ IDOR)، ثمَّ `WR-69`: طلبٌ
      -- مربوطٌ بيومٍ آخرَ لا يُنقَلُ ولا يُكرَّر (`ORDER_ALREADY_LINKED`).
      if not exists (
        select 1 from orders o join riders rd on rd.id = o.rider_id
         where o.id = v_id and rd.user_id = p_viewer and o.created_at >= v_day.updated_at - interval '5 minutes'
           and o.status not in ('cancelled', 'failed')
      ) then
        return jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
      end if;
      if exists (select 1 from mobility_routine_days x where x.move_order_id = v_id) then
        return jsonb_build_object('ok', false, 'reason', 'ORDER_ALREADY_LINKED');
      end if;
    end if;
    begin
      update mobility_routine_days set move_order_id = v_id, updated_at = now() where id = v_day.id;
    exception when unique_violation then
      -- يومانِ مختلفانِ يتسابقانِ على الطلبِ نفسِه: الفهرسُ الفريدُ يحسمُ لواحدٍ (`20261206120100`).
      return jsonb_build_object('ok', false, 'reason', 'ORDER_ALREADY_LINKED');
    end;
    return jsonb_build_object('ok', true, 'outcome', 'linked', 'order_id', v_id);

  when 'day.complete' then
    if v_day.id is null then return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND'); end if;
    if not ((v_day.state = 'DRIVER_CONFIRMED' and v_routine.driver_user_id = p_viewer)
         or (v_day.state = 'HANDED_OFF_TO_MOVE' and v_routine.owner_user_id = p_viewer)) then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    update mobility_routine_days set state = 'COMPLETED', updated_at = now() where id = v_day.id;
    return jsonb_build_object('ok', true);

  when 'day.cancel' then
    if v_day.id is null or v_routine.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
    if v_day.state in ('COMPLETED', 'SKIPPED', 'CANCELLED_WITH_REASON') or v_reason is null then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    update mobility_routine_days
       set state = 'CANCELLED_WITH_REASON', reason = v_reason, updated_at = now()
     where id = v_day.id;
    return jsonb_build_object('ok', true);

  else
    return jsonb_build_object('ok', false, 'reason', 'INVALID');
  end case;
exception when raise_exception then
  if sqlerrm = 'MOBILITY_PASSENGER_NOT_ELIGIBLE' then
    return jsonb_build_object('ok', false, 'reason', 'PASSENGER_NOT_ELIGIBLE');
  end if;
  raise;
end;
$$;
revoke all on function mobility_command(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function mobility_command(uuid, text, jsonb) to service_role;
