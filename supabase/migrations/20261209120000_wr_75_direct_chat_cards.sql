-- migration-phase: expand
-- ============================================================================
-- الغرض: `WR-75` (ADR 0337) — البطاقاتُ التنفيذيّةُ في المحادثةِ المباشرة: إسقاطٌ مشتقٌّ يُعرَضُ أعلى الغرفة،
-- بنوعينِ لا ثالثَ لهما:
--   ١) `routine_day` — يومُ اليومِ لجدولٍ نشطٍ مالكُه راكبُ الغرفةِ وسائقُه سائقُها (`mobility_routine_days`).
--   ٢) `move_order` — (أ) طلبٌ قائمٌ غيرُ منتهٍ راكبُه راكبُ الغرفةِ وسائقُه المُسنَدُ سائقُها: حالةٌ وتحديثٌ وحدَهما؛
--      (ب) يومٌ للزوجِ في `HANDED_OFF_TO_MOVE`: للمالكِ وحدَه، الطلبُ المربوطُ أو الاستردادُ/الربطُ كما `WR-68/69`.
--
-- لا جدولَ ولا عمودَ ولا رسالةَ ولا مؤشّرَ مخزَّن، ولا مُطلِّقٌ جديد، ولا مساسَ بـ`direct_messages` ولا بقيدِ نوعِه،
-- ولا بـ`mobility_command` ولا بحالاتِه. مصدرُ الحقيقةِ واحد: الدالّتانِ تقرآنِ السجلّاتِ القائمةَ وتفوِّضانِ الكتابةَ
-- إلى `mobility_command` في المعاملةِ نفسِها.
--
-- الرؤيةُ (كلُّها شرط): طرفٌ في الغرفةِ بحكمِ `direct_chat_party` (ADR 0334: لا حظرَ في أيِّ اتّجاه، ولا حسابَ محجوبًا
-- ولا ممحوًّا)؛ والجدولُ نشطٌ وطرفاه في الدائرة (`mobility_in_circle`)؛ وطرفا الطلبِ هما طرفا الغرفةِ بالضبط. أيُّ
-- إخفاقٍ ⇒ `CARD_NOT_FOUND` حرفًا كبطاقةٍ لا وجودَ لها، ولا شيءَ عن طلبِ البديلِ للسائق.
--
-- المعرّفُ في المسار (`/v1/direct/:orderId/…`) معرّفُ الغرفة (`direct_threads.id`)، فاسمُ المعاملِ `p_thread`.
-- والهويّةُ رقمُ تيليجرام من الجلسة (`p_telegram_id`) كبقيّةِ دوالِّ المحادثةِ المباشرة.
--
-- التراجع: `drop function direct_card_command(bigint, uuid, text, uuid, text, text, jsonb)` و
--   `drop function direct_cards_view(bigint, uuid)` و`drop function direct_card_counterpart_blocked(uuid)` —
--   بلا فقدِ بيانات؛ لا شيءَ مخزَّنٌ لها.
-- الحالة: منفّذ فعلياً — 2026-12-03.
-- ينتمي إلى: supabase/migrations
-- ============================================================================

-- ── القراءة: إسقاطُ البطاقات ─────────────────────────────────────────────────
/** الطرفُ الآخرُ محجوبٌ على المنصّة — شرطُ البطاقةِ الثالث (لا يمسُّ حكمَ المحادثةِ نفسِها). */
create or replace function direct_card_counterpart_blocked(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select u.is_blocked or u.erased_at is not null from users u where u.id = p_user), true)
$$;
revoke all on function direct_card_counterpart_blocked(uuid) from public, anon, authenticated;

/**
 * بطاقاتُ الغرفةِ كما يراها طرفُها. `{ok:true, role, cards:[…]}` أو `{ok:false, reason:'CARD_NOT_FOUND'}`
 * لغيرِ الطرفِ ولغرفةٍ لا وجودَ لها ولمن بينَه وبينَ الآخرِ حظرٌ — بالحرفِ نفسِه.
 */
create or replace function direct_cards_view(p_telegram_id bigint, p_thread uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_thread direct_threads%rowtype;
  v_cards jsonb := '[]'::jsonb;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread);
  -- والطرفُ الآخرُ محجوبٌ على المنصّة ⇒ لا بطاقة (`direct_chat_party` يُسقِطُ الممحوَّ وحدَه منهما).
  if not found or direct_card_counterpart_blocked(v_party.counterpart_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'CARD_NOT_FOUND');
  end if;
  select * into v_thread from direct_threads where id = p_thread;

  -- يومُ اليومِ كسولًا بالدورةِ القائمةِ نفسِها (لا دورةَ موازية).
  perform mobility_materialize_today(v_party.user_id);

  -- ١) `routine_day`: غيرُ منتهٍ وقبلَ نهايةِ نافذتِه.
  select v_cards || coalesce(jsonb_agg(jsonb_build_object(
           'type', 'routine_day',
           'ref', d.id,
           'label', r.label,
           'state', d.state,
           'present', d.present,
           'reason', d.reason,
           'window_start', d.window_start,
           'window_end', d.window_end,
           'actions', case
             when v_party.role = 'rider' then
               (case when d.state = 'CHECKIN_OPEN' and d.present is distinct from true
                     then '["day.checkin_present"]'::jsonb else '[]'::jsonb end)
               || (case when d.state = 'CHECKIN_OPEN' then '["day.checkin_absent"]'::jsonb else '[]'::jsonb end)
               || '["day.cancel"]'::jsonb
             else
               (case when d.state = 'CHECKIN_OPEN' and d.present is true
                     then '["day.confirm"]'::jsonb else '[]'::jsonb end)
               || (case when d.state in ('CHECKIN_OPEN', 'DRIVER_CONFIRMED')
                     then '["day.apologize"]'::jsonb else '[]'::jsonb end)
           end
         ) order by d.window_start), '[]'::jsonb)
    into v_cards
    from mobility_routine_days d
    join mobility_routines r on r.id = d.routine_id
   where r.owner_user_id = v_thread.rider_user_id
     and r.driver_user_id = v_thread.driver_user_id
     and r.status = 'active'
     and mobility_in_circle(r.circle_id, r.owner_user_id)
     and mobility_in_circle(r.circle_id, r.driver_user_id)
     and d.service_date = v_today
     and d.state in ('SCHEDULED', 'CHECKIN_OPEN', 'DRIVER_CONFIRMED', 'HANDED_OFF_TO_MOVE')
     and now() < d.window_end;

  -- ٢ب) `move_order` لليومِ المُسلَّمِ إلى Move — للمالكِ وحدَه، بلا قيدِ نافذةٍ (تكافؤُ `WR-68/69`).
  if v_party.role = 'rider' then
    select v_cards || coalesce(jsonb_agg(jsonb_build_object(
             'type', 'move_order',
             'source', 'handoff',
             'ref', d.id,
             'label', r.label,
             'state', d.state,
             'order', case when o.id is null then null
                           else jsonb_build_object('order_id', o.id, 'status', o.status, 'updated_at', o.updated_at) end,
             'actions', case when d.move_order_id is null then '["day.recover_move_order"]'::jsonb
                             else '[]'::jsonb end
           ) order by d.window_start), '[]'::jsonb)
      into v_cards
      from mobility_routine_days d
      join mobility_routines r on r.id = d.routine_id
      left join orders o on o.id = d.move_order_id
     where r.owner_user_id = v_thread.rider_user_id
       and r.driver_user_id = v_thread.driver_user_id
       and r.status = 'active'
       and mobility_in_circle(r.circle_id, r.owner_user_id)
       and mobility_in_circle(r.circle_id, r.driver_user_id)
       and d.service_date = v_today
       and d.state = 'HANDED_OFF_TO_MOVE';
  end if;

  -- ٢أ) `move_order` لطلبٍ قائمٍ بين الطرفينِ بالضبط — حالةٌ وتحديثٌ، والفتحُ تنقّلٌ إلى الشاشةِ القائمة.
  -- طلبُ بديلٍ مربوطٌ بيومٍ ليسَ من هذا المسار (مسارُه ٢ب للمالكِ وحدَه).
  select v_cards || coalesce(jsonb_agg(jsonb_build_object(
           'type', 'move_order',
           'source', 'order',
           'ref', o.id,
           'order', jsonb_build_object('order_id', o.id, 'status', o.status, 'updated_at', o.updated_at),
           'actions', '[]'::jsonb
         ) order by o.created_at), '[]'::jsonb)
    into v_cards
    from orders o
    join riders rd on rd.id = o.rider_id
   where rd.user_id = v_thread.rider_user_id
     and o.assigned_driver_id = v_thread.driver_id
     and o.status in ('matched', 'in_progress')
     and not exists (select 1 from mobility_routine_days x where x.move_order_id = o.id);

  return jsonb_build_object('ok', true, 'role', v_party.role, 'cards', v_cards);
end;
$$;
revoke all on function direct_cards_view(bigint, uuid) from public, anon, authenticated;
grant execute on function direct_cards_view(bigint, uuid) to service_role;

-- ── الكتابة: فعلُ بطاقةٍ يُفوَّضُ إلى `mobility_command` ───────────────────────
/**
 * فعلُ بطاقةٍ في معاملةٍ واحدة، وبترتيبِ أقفالِ `mobility_command` (المستخدم ثمَّ اليومُ ثمَّ الجدول)، والفحوصُ
 * بترتيبٍ ملزِم: الطرفُ والحظرُ والحساب ← انتماءُ المرجعِ إلى الزوج ← الهويّةُ والصلاحيّة ← `already` (قبلَ فحصِ
 * الانتهاء) ← `STATE_CHANGED` ← صلاحيّةُ الفعلِ الآن ← التفويض. لا جدولَ تكرارٍ: «الفعلُ نفسُه من الفاعلِ نفسِه
 * والحالةُ نتيجتُه» ⇒ `outcome:'already'` بلا كتابة.
 */
create or replace function direct_card_command(
  p_telegram_id bigint,
  p_thread uuid,
  p_type text,
  p_ref uuid,
  p_action text,
  p_expected_state text,
  p_args jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_thread direct_threads%rowtype;
  v_day mobility_routine_days%rowtype;
  v_routine mobility_routines%rowtype;
  v_viewer uuid;
  v_owner boolean;
  v_reason text;
  v_command text;
  v_cmd_args jsonb;
  v_result jsonb;
  v_none constant jsonb := jsonb_build_object('ok', false, 'reason', 'CARD_NOT_FOUND');
begin
  -- ١–٢) الطرفُ والحظرُ والحسابُ قبلَ أيِّ قفل.
  select * into v_party from direct_chat_party(p_telegram_id, p_thread);
  if not found or direct_card_counterpart_blocked(v_party.counterpart_user_id) then return v_none; end if;
  v_viewer := v_party.user_id;

  -- النوعُ `move_order` من طلبٍ (٢أ) لا فعلَ له؛ والفتحُ تنقّلٌ في الواجهة.
  if p_type not in ('routine_day', 'move_order') or p_ref is null then return v_none; end if;

  -- ترتيبُ الأقفالِ كـ`mobility_command`: المستخدمُ ثمَّ اليومُ ثمَّ الجدول.
  perform 1 from users where id = v_viewer for update;
  select * into v_day from mobility_routine_days where id = p_ref for update;
  if not found then return v_none; end if;
  select * into v_routine from mobility_routines where id = v_day.routine_id for update;

  -- بعدَ القفل: يُعادُ الحكمُ (حظرٌ التزمَ أثناءَ الانتظارِ يغلب — ADR 0334).
  select * into v_party from direct_chat_party(p_telegram_id, p_thread);
  if not found or direct_card_counterpart_blocked(v_party.counterpart_user_id) then return v_none; end if;
  select * into v_thread from direct_threads where id = p_thread;

  -- ٣) المرجعُ للزوجِ نفسِه، والجدولُ نشطٌ وطرفاه في الدائرة، ويومُ اليوم.
  if v_routine.owner_user_id <> v_thread.rider_user_id
     or v_routine.driver_user_id <> v_thread.driver_user_id
     or v_routine.status <> 'active'
     or not mobility_in_circle(v_routine.circle_id, v_routine.owner_user_id)
     or not mobility_in_circle(v_routine.circle_id, v_routine.driver_user_id)
     or v_day.service_date <> (now() at time zone 'Asia/Riyadh')::date then
    return v_none;
  end if;
  v_owner := v_viewer = v_routine.owner_user_id;

  -- ٤) الهويّةُ والصلاحيّة (ضدَّ IDOR): لكلِّ فعلٍ صاحبُه، وبطاقةُ البديلِ للمالكِ وحدَه (السائقُ كالمعدوم).
  if p_type = 'move_order' then
    if not v_owner then return v_none; end if;
    if p_action not in ('day.recover_move_order', 'day.link_move_order') then
      return jsonb_build_object('ok', false, 'reason', 'ACTION_NOT_ALLOWED');
    end if;
  elsif p_action in ('day.checkin_present', 'day.checkin_absent', 'day.cancel') then
    if not v_owner then return jsonb_build_object('ok', false, 'reason', 'ACTION_NOT_ALLOWED'); end if;
  elsif p_action in ('day.confirm', 'day.apologize') then
    if v_owner then return jsonb_build_object('ok', false, 'reason', 'ACTION_NOT_ALLOWED'); end if;
  else
    return jsonb_build_object('ok', false, 'reason', 'ACTION_NOT_ALLOWED');
  end if;

  v_reason := nullif(btrim(coalesce(p_args->>'reason', '')), '');
  if p_action in ('day.cancel', 'day.apologize') and (v_reason is null or length(v_reason) > 140) then
    return jsonb_build_object('ok', false, 'reason', 'INVALID');
  end if;

  -- الربطُ والاستردادُ: متساويا القوّةِ في `mobility_command` نفسِه، وبلا قيدِ نافذة (تكافؤُ `WR-68/69`).
  if p_type = 'move_order' then
    if v_day.move_order_id is null and v_day.state <> 'HANDED_OFF_TO_MOVE' then
      return jsonb_build_object('ok', false, 'reason', 'STATE_CHANGED', 'state', v_day.state);
    end if;
    v_cmd_args := jsonb_build_object('day_id', v_day.id);
    if p_action = 'day.link_move_order' then
      v_cmd_args := v_cmd_args || jsonb_build_object('order_id', p_args->>'order_id');
    end if;
    v_result := mobility_command(v_viewer, p_action, v_cmd_args);
    if v_result->>'reason' = 'DAY_NOT_FOUND' then return v_none; end if;
    if (v_result->>'ok')::boolean and v_day.move_order_id is not null then
      return v_result - 'outcome' || jsonb_build_object('outcome', 'already', 'state', v_day.state);
    end if;
    if (v_result->>'ok')::boolean and v_result->>'outcome' = 'linked' then
      return v_result || jsonb_build_object('outcome', 'done', 'linked', true, 'state', v_day.state);
    end if;
    return v_result;
  end if;

  -- ٥) `already` قبلَ فحصِ الانتهاء: الفعلُ نفسُه من صاحبِه والحالةُ نتيجتُه ⇒ نجاحٌ بلا كتابةٍ ولا إشعار.
  if (p_action = 'day.checkin_present' and v_day.state = 'CHECKIN_OPEN' and v_day.present is true)
     or (p_action = 'day.checkin_absent' and v_day.state = 'SKIPPED' and v_day.present is false)
     or (p_action = 'day.cancel' and v_day.state = 'CANCELLED_WITH_REASON' and v_day.reason = v_reason)
     or (p_action = 'day.confirm' and v_day.state = 'DRIVER_CONFIRMED')
     or (p_action = 'day.apologize' and v_day.state = 'HANDED_OFF_TO_MOVE' and v_day.reason = v_reason) then
    return jsonb_build_object('ok', true, 'outcome', 'already', 'state', v_day.state, 'present', v_day.present);
  end if;

  -- ٦) الحالةُ التي رآها العميلُ تغيّرت ⇒ لا كتابة، والحالةُ الحاليّةُ للتحديثِ الهادئ.
  if p_expected_state is distinct from v_day.state then
    return jsonb_build_object('ok', false, 'reason', 'STATE_CHANGED', 'state', v_day.state,
                              'present', v_day.present);
  end if;

  -- ٧) صلاحيّةُ الفعلِ الآن: نافذةُ البطاقةِ انتهت ⇒ لا بطاقة.
  if now() >= v_day.window_end then return v_none; end if;

  -- ٨) التفويضُ إلى `mobility_command` في المعاملةِ نفسِها.
  v_command := case p_action when 'day.checkin_present' then 'day.checkin'
                             when 'day.checkin_absent' then 'day.checkin'
                             else p_action end;
  v_cmd_args := jsonb_build_object('day_id', v_day.id);
  if p_action = 'day.checkin_present' then v_cmd_args := v_cmd_args || '{"present":true}'::jsonb; end if;
  if p_action = 'day.checkin_absent' then v_cmd_args := v_cmd_args || '{"present":false}'::jsonb; end if;
  if v_reason is not null then v_cmd_args := v_cmd_args || jsonb_build_object('reason', v_reason); end if;
  v_result := mobility_command(v_viewer, v_command, v_cmd_args);
  if v_result->>'reason' = 'DAY_NOT_FOUND' then return v_none; end if;
  if not (v_result->>'ok')::boolean then return v_result; end if;

  select * into v_day from mobility_routine_days where id = p_ref;
  return jsonb_build_object('ok', true, 'outcome', 'done', 'state', v_day.state, 'present', v_day.present);
end;
$$;
revoke all on function direct_card_command(bigint, uuid, text, uuid, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function direct_card_command(bigint, uuid, text, uuid, text, text, jsonb) to service_role;
