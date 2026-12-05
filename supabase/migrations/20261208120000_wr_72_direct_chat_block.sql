-- migration-phase: expand
-- ============================================================================
-- الغرض: `WR-72` (ADR 0334) — إخضاعُ المحادثةِ المباشرةِ (`/v1/direct/*`) للحظرِ في شبكةِ الثقة.
-- أثبتَت `tests/integration/wr-72-direct-chat-block.test.ts` قبلَ هذه الهجرةِ أنَّ الحظرَ في أيِّ اتّجاهٍ لا يقطعُ
-- المحادثةَ المباشرة: الطرفانِ يقرآنِ ويكتبانِ ويتّصلانِ، والغرفةُ في القائمتين، والمكالمةُ الحيّةُ والإشعاراتُ
-- المعلّقةُ باقية، و`export_my_data` لا يحملُ الرسائلَ المباشرة.
--
-- الآن — بالتواقيعِ نفسِها، وكلُّ دالّةٍ منسوخةٌ حرفًا عن `20261120150000` ما عدا شرطِ الحظر:
--   ١) `direct_chat_party`: الحسابُ المحجوبُ على المنصّة، أو حظرٌ بينَ الطرفين (`mobility_blocked_between`)
--      ⇒ ليسَ طرفًا. فكلُّ دالّةٍ تمرُّ به (الصفحةُ والإرسالُ والردُّ والمقروءُ والحذفُ والحضورُ والمكالماتُ
--      الأربع) تردُّ `CHAT_NOT_FOUND` حرفًا كغرفةٍ لا وجودَ لها (No Block Oracle).
--   ٢) الإرسالُ وبدءُ المكالمةِ وإجابتُها والحضورُ: يُعادُ الحكمُ بعدَ قفلِ الغرفة، والحضورُ يأخذُ القفلَ نفسَه —
--      فحظرٌ التزمَ أثناءَ الانتظارِ يغلب (لا رسالةَ ولا مكالمةَ ولا «متّصل» بعدَه).
--   ٣) `enqueue_direct_chat_notice`: لا إشعارَ بينَ طرفينِ بينَهما حظر.
--   ٤) `direct_thread_ensure` و`rider_direct_thread`: لا فتحَ ولا مفضّلةَ (كطلبٍ بلا سائق)، وإزالةُ المفضّلةِ كمن لا
--      غرفةَ له. `direct_chat_actor`: المحجوبُ على المنصّةِ لا يُحَلّ. `set_direct_thread_setting`: `CHAT_NOT_FOUND`.
--   ٥) القوائمُ الثلاث: الغرفةُ المحظورةُ لا تظهر، و«سائقو رحلاتي» كمن لم يُراسِل.
--   ٦) مُطلِّقٌ جديدٌ `direct_chat_on_block` على `network_relationships` (لا على مسارِ الطلب): داخلَ معاملةِ الحظرِ
--      وبقفلِ الغرفةِ نفسِه، يُنهي المكالمةَ الحيّة (`missed`/`completed`)، ويُلغي الإشعاراتِ المعلّقةَ للغرفة،
--      ويمحو الحضور. و`direct_chat_block_ended_calls` تقرأُ للبوّابةِ ما أُنهيَ لتبثَّ `call:state ended`.
--   ٧) `export_my_data` منسوخةٌ حرفًا عن `20261203121100` ولا يزيدُ فيها إلّا قسمُ `directMessages`.
--
-- رفعُ الحظرِ لا يُعيدُ مكالمةً ولا إشعارًا ملغًى: يعودُ الوصولُ إلى الرسائلِ السابقةِ بقواعدِ العلاقةِ كما هي.
-- لا جدولَ ولا عمودَ ولا فهرسَ ولا صلاحيّةَ جديدةٌ لغيرِ `service_role`. محادثةُ الطلبِ ومسارُ الطلبِ والإسنادِ لم يُلمَسا.
--
-- التراجع: بالقاعدةِ وحدَها — `drop trigger direct_chat_on_block on network_relationships`، و`drop function`
--   لـ`direct_chat_on_block()` و`direct_chat_block_ended_calls(uuid)`، ثمَّ إعادةُ تعريفِ الدوالِّ من `20261120150000`
--   و`export_my_data` من `20261203121100` حرفًا. بلا فقدِ بيانات؛ المكالماتُ المنتهيةُ والإشعاراتُ الملغاةُ تبقى كذلك.
-- الحالة: منفّذ فعلياً — 2026-12-01.
-- ينتمي إلى: supabase/migrations
-- ============================================================================

-- ── ١) الطرفُ والحكم: الحظرُ يُسقِطُ الطرف ──────────────────────────────────────
/**
 * طرفُ المحادثةِ المباشرةِ وحكمُها. صفٌّ واحدٌ أو لا شيء (ليسَ طرفاً، أو حسابٌ ممحوّ).
 * `reason`: `null` (يكتب) | `wait_rider` (السائقُ ينتظرُ أن يبدأَ الراكب) |
 * `rider_restricted` (الراكبُ لا يسمحُ الآنَ) | `driver_unavailable` (السائقُ غيرُ متاحٍ ولا يستقبل).
 */
create or replace function direct_chat_party(p_telegram_id bigint, p_thread_id uuid)
returns table (
  user_id uuid,
  role text,
  city_id uuid,
  writable boolean,
  reason text,
  counterpart_user_id uuid,
  driver_available boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user users%rowtype;
  v_thread direct_threads%rowtype;
  v_other users%rowtype;
  v_available boolean;
  v_role text;
  v_reason text;
begin
  select * into v_user from users u where u.telegram_id = p_telegram_id;
  if not found or v_user.erased_at is not null then
    return;
  end if;
  select * into v_thread from direct_threads t where t.id = p_thread_id;
  if not found then
    return;
  end if;
  if v_thread.rider_user_id = v_user.id then
    v_role := 'rider';
  elsif v_thread.driver_user_id = v_user.id then
    v_role := 'driver';
  else
    return;
  end if;
  select * into v_other from users u
   where u.id = case when v_role = 'rider' then v_thread.driver_user_id else v_thread.rider_user_id end;
  if not found or v_other.erased_at is not null then
    return;
  end if;
  -- WR-72: الحسابُ المحجوبُ على المنصّة، والحظرُ في شبكةِ الثقةِ في أيِّ اتّجاه ⇒ ليسَ طرفًا (كالمعدوم).
  if v_user.is_blocked or mobility_blocked_between(v_user.id, v_other.id) then
    return;
  end if;

  select coalesce(da.is_available, false) into v_available
    from driver_availability da where da.driver_id = v_thread.driver_id;
  v_available := coalesce(v_available, false);

  if v_role = 'rider' then
    if not v_available and not v_thread.driver_accepts_offline then
      v_reason := 'driver_unavailable';
    end if;
  else
    if v_thread.started_at is null then
      v_reason := 'wait_rider';
    elsif not (
      v_thread.rider_allows_driver_anytime
      or coalesce(v_thread.rider_last_message_at > now() - direct_chat_reply_window(), false)
      or coalesce(v_thread.on_the_way_until > now(), false)
    ) then
      v_reason := 'rider_restricted';
    end if;
  end if;

  return query select v_user.id, v_role, v_thread.city_id, v_reason is null, v_reason, v_other.id,
    v_available;
end;
$$;
revoke all on function direct_chat_party(bigint, uuid) from public, anon, authenticated;

-- ── ٣) الإشعار: لا إشعارَ بينَ طرفينِ بينَهما حظر ──────────────────────────────
/**
 * إشعارُ رسالةٍ مباشرة: الغائبُ فوراً، والحاضرُ يُمهَلُ 20 ثانيةً فيُطوى إن قرأ، ولا يُكرَّرُ
 * إشعارٌ ما دامَ سابقُه لم يُرسَل. الحمولةُ تحملُ اسمَ المرسِلِ الأوّلَ (لا طلبَ يُذكَر).
 */
create or replace function enqueue_direct_chat_notice(
  p_thread_id uuid,
  p_recipient_user_id uuid,
  p_sender_role text,
  p_seq bigint
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_thread direct_threads%rowtype;
  v_present boolean;
  v_kind text;
  v_body text;
  v_sender_name text;
begin
  select * into v_thread from direct_threads t where t.id = p_thread_id;
  if not found then
    return false;
  end if;
  -- WR-72: لا إشعارَ بينَ طرفينِ بينَهما حظر.
  if mobility_blocked_between(v_thread.rider_user_id, v_thread.driver_user_id) then
    return false;
  end if;
  if exists (
    select 1 from notification_outbox n
     where n.kind = 'order_chat_message'
       and n.recipient_user_id = p_recipient_user_id
       and n.status in ('pending', 'sending')
       and (n.payload ->> 'direct_thread_id') = p_thread_id::text
       and coalesce(n.payload ->> 'call', 'false') <> 'true'
  ) then
    return false;
  end if;

  select m.kind, m.body into v_kind, v_body
    from direct_messages m where m.thread_id = p_thread_id and m.seq = p_seq;
  if v_kind = 'call' then
    v_kind := case when v_body = '📞 ✕' then 'call_missed' else 'call' end;
  end if;

  v_present := case
    when p_recipient_user_id = v_thread.rider_user_id then coalesce(v_thread.rider_active_until > now(), false)
    else coalesce(v_thread.driver_active_until > now(), false)
  end;

  select nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), '') into v_sender_name
    from users u
   where u.id = case when p_sender_role = 'rider' then v_thread.rider_user_id else v_thread.driver_user_id end;

  insert into notification_outbox (
    city_id, kind, order_id, recipient_user_id, status, next_attempt_at, dedup_key, payload
  ) values (
    v_thread.city_id, 'order_chat_message', v_thread.anchor_order_id, p_recipient_user_id, 'pending',
    now() + make_interval(secs => case when v_present and v_kind is distinct from 'call_missed' then 20 else 0 end),
    'direct_chat:' || p_thread_id::text || ':' || p_recipient_user_id::text || ':' || p_seq::text,
    jsonb_build_object(
      'order_id', v_thread.anchor_order_id,
      'direct_thread_id', p_thread_id,
      'seq', p_seq,
      'sender_role', p_sender_role,
      'sender_name', v_sender_name,
      'recipient_role', case when p_sender_role = 'rider' then 'driver' else 'rider' end,
      'message_kind', coalesce(v_kind, 'text')
    )
  )
  on conflict do nothing;
  return found;
end;
$$;
revoke all on function enqueue_direct_chat_notice(uuid, uuid, text, bigint) from public, anon, authenticated;

-- ── ٢) الإرسالُ والحضورُ والمكالمة: الحكمُ يُعادُ بعدَ القفل ─────────────────────
create or replace function post_direct_message_kind(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_client_message_id uuid,
  p_kind text,
  p_body text,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_row direct_messages%rowtype;
  v_status text := 'added';
  v_kind text := coalesce(p_kind, 'text');
  v_body text := p_body;
  v_payload jsonb := null;
  v_lat numeric;
  v_lng numeric;
  v_accuracy numeric;
  v_label text;
begin
  if p_client_message_id is null then
    return jsonb_build_object('ok', false, 'error', 'CLIENT_ID_INVALID');
  end if;

  if v_kind = 'text' then
    if v_body is null or length(btrim(v_body)) < 1 then
      return jsonb_build_object('ok', false, 'error', 'MESSAGE_EMPTY');
    end if;
    if length(v_body) > 1000 then
      return jsonb_build_object('ok', false, 'error', 'MESSAGE_TOO_LONG');
    end if;
  elsif v_kind = 'location' then
    if p_payload is null
       or jsonb_typeof(p_payload -> 'lat') is distinct from 'number'
       or jsonb_typeof(p_payload -> 'lng') is distinct from 'number' then
      return jsonb_build_object('ok', false, 'error', 'LOCATION_INVALID');
    end if;
    v_lat := (p_payload ->> 'lat')::numeric;
    v_lng := (p_payload ->> 'lng')::numeric;
    if v_lat < -90 or v_lat > 90 or v_lng < -180 or v_lng > 180 then
      return jsonb_build_object('ok', false, 'error', 'LOCATION_INVALID');
    end if;
    if jsonb_typeof(p_payload -> 'accuracy_m') = 'number' then
      v_accuracy := (p_payload ->> 'accuracy_m')::numeric;
      if v_accuracy < 0 or v_accuracy > 100000 then
        v_accuracy := null;
      end if;
    end if;
    if jsonb_typeof(p_payload -> 'label') = 'string' then
      v_label := nullif(btrim(p_payload ->> 'label'), '');
      if v_label is not null and length(v_label) > 120 then
        return jsonb_build_object('ok', false, 'error', 'LOCATION_INVALID');
      end if;
    end if;
    v_payload := jsonb_build_object(
      'lat', round(v_lat, 6),
      'lng', round(v_lng, 6),
      'accuracy_m', case when v_accuracy is null then null else round(v_accuracy, 1) end,
      'label', v_label
    );
    v_body := coalesce(v_label, round(v_lat, 6)::text || ',' || round(v_lng, 6)::text);
  else
    -- لا وسائطَ في المحادثةِ المباشرة: لا مكنسةَ لها خارجَ الطلب.
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_KIND_INVALID');
  end if;

  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  -- WR-72: يُعادُ الحكمُ بعدَ القفل — حظرٌ التزمَ أثناءَ الانتظارِ يغلب.
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;

  select * into v_row from direct_messages m
   where m.thread_id = p_thread_id
     and m.sender_user_id = v_party.user_id
     and m.client_message_id = p_client_message_id;
  if v_row.id is not null then
    return jsonb_build_object('ok', true, 'status', 'duplicate',
      'message', direct_message_view(v_row.id, v_party.user_id));
  end if;

  if not v_party.writable then
    return jsonb_build_object('ok', false, 'error', 'CHAT_CLOSED', 'reason', v_party.reason);
  end if;

  insert into direct_messages (
    thread_id, city_id, sender_user_id, sender_role, client_message_id, body, kind, payload
  ) values (
    p_thread_id, v_party.city_id, v_party.user_id, v_party.role, p_client_message_id, v_body,
    v_kind, v_payload
  )
  on conflict (thread_id, sender_user_id, client_message_id) do nothing
  returning * into v_row;

  if v_row.id is null then
    v_status := 'duplicate';
    select * into v_row from direct_messages m
     where m.thread_id = p_thread_id
       and m.sender_user_id = v_party.user_id
       and m.client_message_id = p_client_message_id;
  end if;

  if v_status = 'added' then
    update direct_threads t
       set last_message_at = now(),
           started_at = case when v_party.role = 'rider' then coalesce(t.started_at, now()) else t.started_at end,
           rider_last_message_at = case when v_party.role = 'rider' then now() else t.rider_last_message_at end,
           rider_last_read_seq = case when v_party.role = 'rider'
             then greatest(t.rider_last_read_seq, v_row.seq) else t.rider_last_read_seq end,
           driver_last_read_seq = case when v_party.role = 'driver'
             then greatest(t.driver_last_read_seq, v_row.seq) else t.driver_last_read_seq end,
           updated_at = now()
     where t.id = p_thread_id;
    perform enqueue_direct_chat_notice(p_thread_id, v_party.counterpart_user_id, v_party.role, v_row.seq);
  end if;

  return jsonb_build_object(
    'ok', true,
    'status', v_status,
    'message', direct_message_view(v_row.id, v_party.user_id)
  );
end;
$$;
revoke all on function post_direct_message_kind(bigint, uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function post_direct_message_kind(bigint, uuid, uuid, text, text, jsonb) to service_role;

create or replace function touch_direct_chat_presence(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_active boolean
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_until timestamptz := case when p_active then now() + interval '45 seconds' else null end;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  -- WR-72: يُعادُ الحكمُ بعدَ القفل — حظرٌ التزمَ أثناءَ الانتظارِ يغلب.
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  update direct_threads t
     set rider_active_until = case when v_party.role = 'rider' then v_until else t.rider_active_until end,
         driver_active_until = case when v_party.role = 'driver' then v_until else t.driver_active_until end
   where t.id = p_thread_id;
  return jsonb_build_object('ok', true, 'active', p_active);
end;
$$;
revoke all on function touch_direct_chat_presence(bigint, uuid, boolean) from public, anon, authenticated;
grant execute on function touch_direct_chat_presence(bigint, uuid, boolean) to service_role;

create or replace function start_direct_call(p_telegram_id bigint, p_thread_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_thread direct_threads%rowtype;
  v_live direct_calls%rowtype;
  v_id uuid;
  v_next_seq bigint;
  v_caller_name text;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  -- WR-72: يُعادُ الحكمُ بعدَ القفل — حظرٌ التزمَ أثناءَ الانتظارِ يغلب.
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform direct_call_expire(p_thread_id);

  select * into v_live from direct_calls c
   where c.thread_id = p_thread_id and c.state in ('ringing', 'active');
  if v_live.id is not null then
    if v_live.state = 'ringing' and v_live.callee_user_id = v_party.user_id then
      return jsonb_build_object('ok', true, 'status', 'incoming',
        'call', direct_call_json(v_live.id, v_party.user_id));
    end if;
    return jsonb_build_object('ok', false, 'error', 'CALL_BUSY',
      'call', direct_call_json(v_live.id, v_party.user_id));
  end if;
  if not v_party.writable then
    return jsonb_build_object('ok', false, 'error', 'CHAT_CLOSED', 'reason', v_party.reason);
  end if;

  select * into v_thread from direct_threads t where t.id = p_thread_id;
  v_id := gen_random_uuid();
  insert into direct_calls (id, thread_id, city_id, caller_user_id, callee_user_id, caller_role)
  values (v_id, p_thread_id, v_party.city_id, v_party.user_id, v_party.counterpart_user_id, v_party.role);

  select coalesce(max(m.seq), 0) + 1 into v_next_seq from direct_messages m where m.thread_id = p_thread_id;
  select nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), '') into v_caller_name
    from users u where u.id = v_party.user_id;
  insert into notification_outbox (
    city_id, kind, order_id, recipient_user_id, status, next_attempt_at, dedup_key, payload
  ) values (
    v_party.city_id, 'order_chat_message', v_thread.anchor_order_id, v_party.counterpart_user_id, 'pending', now(),
    'direct_call:' || v_id::text,
    jsonb_build_object(
      'order_id', v_thread.anchor_order_id,
      'direct_thread_id', p_thread_id,
      'seq', v_next_seq,
      'sender_role', v_party.role,
      'sender_name', v_caller_name,
      'recipient_role', case when v_party.role = 'rider' then 'driver' else 'rider' end,
      'message_kind', 'call_ringing',
      'call', true,
      'call_id', v_id
    )
  )
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'status', 'started', 'call', direct_call_json(v_id, v_party.user_id));
end;
$$;
revoke all on function start_direct_call(bigint, uuid) from public, anon, authenticated;
grant execute on function start_direct_call(bigint, uuid) to service_role;

create or replace function answer_direct_call(p_telegram_id bigint, p_thread_id uuid, p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_call direct_calls%rowtype;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  -- WR-72: يُعادُ الحكمُ بعدَ القفل — حظرٌ التزمَ أثناءَ الانتظارِ يغلب.
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform direct_call_expire(p_thread_id);
  select * into v_call from direct_calls c where c.id = p_call_id and c.thread_id = p_thread_id;
  if v_call.id is null or v_call.callee_user_id is distinct from v_party.user_id then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;
  if v_call.state <> 'ringing' then
    return jsonb_build_object('ok', false, 'error', 'CALL_ENDED',
      'call', direct_call_json(v_call.id, v_party.user_id));
  end if;
  update direct_calls set state = 'active', answered_at = now() where id = v_call.id;
  update notification_outbox
     set status = 'canceled', updated_at = now()
   where dedup_key = 'direct_call:' || v_call.id::text and status = 'pending';
  return jsonb_build_object('ok', true, 'status', 'active', 'call', direct_call_json(v_call.id, v_party.user_id));
end;
$$;
revoke all on function answer_direct_call(bigint, uuid, uuid) from public, anon, authenticated;
grant execute on function answer_direct_call(bigint, uuid, uuid) to service_role;

-- ── ٤) الفتحُ والفاعل ──────────────────────────────────────────────────────────
/**
 * العلاقةُ لراكبٍ وسائقٍ جمعَهما طلبٌ أُسنِد (`matched` · `in_progress` · `completed`) — تُنشأُ
 * إن غابَت. داخليّةٌ: يستدعيها المفضِّلُ وفاتحُ المحادثة. `null` ⇒ لا طلبَ يجمعُهما.
 */
create or replace function direct_thread_ensure(p_rider_user_id uuid, p_driver_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_order orders%rowtype;
  v_driver_user uuid;
begin
  -- WR-72: لا علاقةَ تُفتَحُ أو تُنشأُ بينَ طرفينِ بينَهما حظر — كمن لا طلبَ يجمعُهما.
  if mobility_blocked_between(p_rider_user_id, (select d.user_id from drivers d where d.id = p_driver_id)) then
    return null;
  end if;
  select t.id into v_id from direct_threads t
   where t.rider_user_id = p_rider_user_id and t.driver_id = p_driver_id;
  if v_id is not null then
    return v_id;
  end if;
  select o.* into v_order
    from orders o
    join riders r on r.id = o.rider_id
   where r.user_id = p_rider_user_id
     and o.assigned_driver_id = p_driver_id
     and o.status in ('matched', 'in_progress', 'completed')
   order by o.created_at desc
   limit 1;
  if v_order.id is null then
    return null;
  end if;
  select d.user_id into v_driver_user from drivers d where d.id = p_driver_id;
  if v_driver_user is null or v_driver_user = p_rider_user_id then
    return null;
  end if;
  insert into direct_threads (city_id, rider_user_id, driver_id, driver_user_id, anchor_order_id)
  values (v_order.city_id, p_rider_user_id, p_driver_id, v_driver_user, v_order.id)
  on conflict (rider_user_id, driver_id) do nothing
  returning id into v_id;
  if v_id is null then
    select t.id into v_id from direct_threads t
     where t.rider_user_id = p_rider_user_id and t.driver_id = p_driver_id;
  end if;
  return v_id;
end;
$$;
revoke all on function direct_thread_ensure(uuid, uuid) from public, anon, authenticated;

/** يُحلُّ المستخدمُ الحيُّ من معرّفِ تيليجرام — `null` للممحوِّ وغيرِ الموجود، وللمحجوبِ على المنصّة (WR-72). */
create or replace function direct_chat_actor(p_telegram_id bigint)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.id from users u where u.telegram_id = p_telegram_id and u.erased_at is null and not u.is_blocked
$$;
revoke all on function direct_chat_actor(bigint) from public, anon, authenticated;

-- ── ٤–٥) الفتحُ والإعدادُ والقوائم ─────────────────────────────────────────────
/**
 * يفتحُ المحادثةَ المباشرة (أو يُفضِّلُ السائق) من طلبٍ أو من سائق. `p_action`:
 * `open` (لا يُغيّرُ المفضّلة) · `favorite` · `unfavorite`.
 */
create or replace function rider_direct_thread(
  p_telegram_id bigint,
  p_order_id uuid,
  p_driver_id uuid,
  p_action text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := direct_chat_actor(p_telegram_id);
  v_driver uuid := p_driver_id;
  v_thread uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if p_action is null or p_action not in ('open', 'favorite', 'unfavorite') then
    return jsonb_build_object('ok', false, 'error', 'ACTION_INVALID');
  end if;
  if p_order_id is not null then
    v_driver := direct_order_driver(v_user, p_order_id);
  end if;
  if v_driver is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  -- WR-72: بينَهما حظر ⇒ كمن لا غرفةَ له: لا فتحَ ولا مفضّلةَ ولا كتابة.
  if mobility_blocked_between(v_user, (select d.user_id from drivers d where d.id = v_driver)) then
    if p_action = 'unfavorite' then
      return jsonb_build_object('ok', true, 'thread_id', null, 'favorite', false);
    end if;
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if p_action = 'unfavorite' then
    update direct_threads set rider_favorite_at = null, updated_at = now()
     where rider_user_id = v_user and driver_id = v_driver
     returning id into v_thread;
    if v_thread is null then
      return jsonb_build_object('ok', true, 'thread_id', null, 'favorite', false);
    end if;
    return jsonb_build_object('ok', true, 'thread_id', v_thread,
      'state', direct_thread_state_json(v_thread, v_user));
  end if;
  v_thread := direct_thread_ensure(v_user, v_driver);
  if v_thread is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  if p_action = 'favorite' then
    update direct_threads set rider_favorite_at = coalesce(rider_favorite_at, now()), updated_at = now()
     where id = v_thread;
  end if;
  return jsonb_build_object('ok', true, 'thread_id', v_thread,
    'state', direct_thread_state_json(v_thread, v_user));
end;
$$;
revoke all on function rider_direct_thread(bigint, uuid, uuid, text) from public, anon, authenticated;
grant execute on function rider_direct_thread(bigint, uuid, uuid, text) to service_role;

/**
 * إعدادُ العلاقة. الراكب: `allow_driver_anytime` · `on_the_way`. السائق: `accept_offline`.
 * إعدادُ الطرفِ الآخرِ يُرفَضُ بـ`SETTING_INVALID`.
 */
create or replace function set_direct_thread_setting(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_setting text,
  p_enabled boolean
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := direct_chat_actor(p_telegram_id);
  v_thread direct_threads%rowtype;
  v_role text;
begin
  if v_user is null or p_enabled is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  select * into v_thread from direct_threads t where t.id = p_thread_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  v_role := case when v_thread.rider_user_id = v_user then 'rider'
                 when v_thread.driver_user_id = v_user then 'driver' end;
  if v_role is null
     or mobility_blocked_between(v_thread.rider_user_id, v_thread.driver_user_id) then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  if v_role = 'rider' and p_setting = 'allow_driver_anytime' then
    update direct_threads
       set rider_allows_driver_anytime = p_enabled,
           on_the_way_until = case when p_enabled then null else on_the_way_until end,
           updated_at = now()
     where id = p_thread_id;
  elsif v_role = 'rider' and p_setting = 'on_the_way' then
    update direct_threads
       set on_the_way_until = case when p_enabled then now() + direct_chat_on_the_way_window() end,
           updated_at = now()
     where id = p_thread_id;
  elsif v_role = 'driver' and p_setting = 'accept_offline' then
    update direct_threads set driver_accepts_offline = p_enabled, updated_at = now()
     where id = p_thread_id;
  else
    return jsonb_build_object('ok', false, 'error', 'SETTING_INVALID');
  end if;
  return jsonb_build_object('ok', true, 'state', direct_thread_state_json(p_thread_id, v_user));
end;
$$;
revoke all on function set_direct_thread_setting(bigint, uuid, text, boolean) from public, anon, authenticated;
grant execute on function set_direct_thread_setting(bigint, uuid, text, boolean) to service_role;

/** قائمةُ الراكب: المفضّلون، ومن بدأَ معهم محادثة — الأحدثُ نشاطاً أوّلاً. */
create or replace function list_rider_direct_threads(p_telegram_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := direct_chat_actor(p_telegram_id);
  v_items jsonb;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb) into v_items
    from (
      select jsonb_build_object(
               'thread_id', t.id,
               'driver_id', t.driver_id,
               'first_name', nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), ''),
               'vehicle_type', d.vehicle_type,
               'rating_average', d.rating_average,
               'rating_count', d.rating_count,
               'favorite_at', t.rider_favorite_at,
               'state', direct_thread_state_json(t.id, v_user)
             ) as item,
             greatest(coalesce(t.last_message_at, '-infinity'::timestamptz),
                      coalesce(t.rider_favorite_at, '-infinity'::timestamptz)) as sort_at
        from direct_threads t
        join users u on u.id = t.driver_user_id and u.erased_at is null
        join drivers d on d.id = t.driver_id
       where t.rider_user_id = v_user
         and (t.rider_favorite_at is not null or t.started_at is not null)
         and not mobility_blocked_between(t.rider_user_id, t.driver_user_id)
       limit 200
    ) x;
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;
revoke all on function list_rider_direct_threads(bigint) from public, anon, authenticated;
grant execute on function list_rider_direct_threads(bigint) to service_role;

/**
 * قائمةُ السائق «عملائي»: من أضافَه إلى مفضّلتِه أو بدأَ معه محادثة. لا رقمَ هاتفٍ ولا اسمَ
 * كاملاً: الاسمُ الأوّلُ وعددُ الرحلاتِ المكتملةِ بينهما يكفيانِ للتعرّف.
 */
create or replace function list_driver_direct_clients(p_telegram_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := direct_chat_actor(p_telegram_id);
  v_items jsonb;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb) into v_items
    from (
      select jsonb_build_object(
               'thread_id', t.id,
               'first_name', nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), ''),
               'favorite', t.rider_favorite_at is not null,
               'favorite_at', t.rider_favorite_at,
               'rides_together', (
                 select count(*) from orders o join riders r on r.id = o.rider_id
                  where r.user_id = t.rider_user_id and o.assigned_driver_id = t.driver_id
                    and o.status = 'completed'
               ),
               'state', direct_thread_state_json(t.id, v_user)
             ) as item,
             greatest(coalesce(t.last_message_at, '-infinity'::timestamptz),
                      coalesce(t.rider_favorite_at, '-infinity'::timestamptz)) as sort_at
        from direct_threads t
        join users u on u.id = t.rider_user_id and u.erased_at is null
       where t.driver_user_id = v_user
         and (t.rider_favorite_at is not null or t.started_at is not null)
         and not mobility_blocked_between(t.rider_user_id, t.driver_user_id)
       limit 200
    ) x;
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;
revoke all on function list_driver_direct_clients(bigint) from public, anon, authenticated;
grant execute on function list_driver_direct_clients(bigint) to service_role;

/** سائقو رحلاتٍ بعينِها للراكب — لبطاقاتِ «رحلاتي»: الاسمُ الأوّلُ والمفضّلة. */
create or replace function list_rider_ride_drivers(p_telegram_id bigint, p_order_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := direct_chat_actor(p_telegram_id);
  v_items jsonb;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', o.id,
           'driver_id', o.assigned_driver_id,
           'first_name', nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), ''),
           'favorite', t.rider_favorite_at is not null,
           'thread_id', t.id
         )), '[]'::jsonb) into v_items
    from orders o
    join riders r on r.id = o.rider_id and r.user_id = v_user
    join drivers d on d.id = o.assigned_driver_id
    join users u on u.id = d.user_id and u.erased_at is null
    left join direct_threads t on t.rider_user_id = v_user and t.driver_id = o.assigned_driver_id
          and not mobility_blocked_between(t.rider_user_id, t.driver_user_id)
   where o.id = any(coalesce(p_order_ids[1:100], '{}'::uuid[]))
     and o.status in ('matched', 'in_progress', 'completed');
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;
revoke all on function list_rider_ride_drivers(bigint, uuid[]) from public, anon, authenticated;
grant execute on function list_rider_ride_drivers(bigint, uuid[]) to service_role;

-- ── ٦) الحظرُ يقطعُ الغرفةَ في معاملتِه ─────────────────────────────────────────

/**
 * الحظرُ في أيِّ اتّجاهٍ بينَ راكبٍ وسائق: لكلِّ غرفةٍ بينَهما (بقفلِها، مرتّبةً بالمعرّفِ) تُنهى المكالمةُ الحيّة —
 * `missed` للرنّانةِ و`completed` للمُجابة، وإشعارُ «فائتة» لا يُنشأُ لأنَّ الحظرَ مرئيٌّ في المعاملة — وتُلغى
 * الإشعاراتُ المعلّقةُ للغرفة، ويُمحى الحضور. لا يُمَسُّ نصٌّ ولا إعداد.
 */
create or replace function direct_chat_on_block()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_thread uuid;
  v_call record;
begin
  if new.state <> 'blocked' then return new; end if;
  for v_thread in
    select t.id from direct_threads t
     where (t.rider_user_id = new.owner_user_id and t.driver_user_id = new.counterpart_user_id)
        or (t.rider_user_id = new.counterpart_user_id and t.driver_user_id = new.owner_user_id)
     order by t.id
  loop
    perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || v_thread::text, 0));
    for v_call in
      select c.id, c.state from direct_calls c
       where c.thread_id = v_thread and c.state in ('ringing', 'active')
       order by c.created_at
    loop
      perform direct_call_finish(v_call.id, case when v_call.state = 'active' then 'completed' else 'missed' end);
    end loop;
    update notification_outbox n
       set status = 'canceled', updated_at = now()
     where n.kind = 'order_chat_message'
       and n.status = 'pending'
       and (n.payload ->> 'direct_thread_id') = v_thread::text;
    update direct_threads t
       set rider_active_until = null, driver_active_until = null
     where t.id = v_thread;
  end loop;
  return new;
end;
$$;
revoke all on function direct_chat_on_block() from public, anon, authenticated;
drop trigger if exists direct_chat_on_block on network_relationships;
create trigger direct_chat_on_block
  after insert or update of state on network_relationships
  for each row execute function direct_chat_on_block();

/**
 * للبوّابةِ بعدَ أمرِ حظرٍ ناجح: مكالماتُ غرفِ صاحبِ الأمرِ المحظورةِ التي انتهت في الدقيقةِ الأخيرة — لتبثَّ
 * `call:state ended` فيُغلقَ العميلانِ المكالمةَ فورًا. معرّفاتٌ فقط، والغرفةُ لا تُفتَحُ بها.
 */
create or replace function direct_chat_block_ended_calls(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('thread_id', c.thread_id, 'call_id', c.id)
           order by c.ended_at), '[]'::jsonb)
    from direct_calls c
    join direct_threads t on t.id = c.thread_id
   where (t.rider_user_id = p_user_id or t.driver_user_id = p_user_id)
     and c.state = 'ended'
     and c.ended_at > now() - interval '1 minute'
     and mobility_blocked_between(t.rider_user_id, t.driver_user_id)
$$;
revoke all on function direct_chat_block_ended_calls(uuid) from public, anon, authenticated;
grant execute on function direct_chat_block_ended_calls(uuid) to service_role;

-- ── ٧) التنزيل: الرسائلُ المباشرةُ لصاحبِها ────────────────────────────────────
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
      ), '[]'::jsonb)
    )
  );
end;
$fn$;
