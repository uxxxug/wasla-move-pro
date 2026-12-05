-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-53 — جودةُ محادثةِ الطلب (ADR 0315). يُضيفُ:
--   ١. حذفَ الرسالةِ «لدى الجميع»: صاحبُها وحدَه، خلالَ 24 ساعةً من إرسالِها، وما عدا سطرَ
--      المكالمة. المحتوى يُمحى من الصفِّ فعلاً (لا إخفاءٌ في العرض): الجسمُ رمزٌ محايد،
--      والحمولةُ `null`، والملفُّ يُفكُّ عن الرسالةِ فتحذفُه المكنسةُ (`message_gone`).
--      وإشعارُ تيليجرامَ المعلَّقُ لتلك الرسالةِ يُلغى.
--   ٢. الردَّ على رسالة: `reply_to_seq` في الصفّ، و`reply_to` في العرض (مقتطفٌ قصير).
--   ٣. حضورَ المستخدمِ أمامَ المحادثة: `order_message_reads.active_until` — يُجدِّدُه المقبسُ
--      كلَّ 25 ثانيةً والمستخدمُ أمامَ الشاشة، ويُصفَّرُ حينَ يغيب.
--   ٤. توقيتَ إشعارِ الرسالة: الغائبُ يُبلَّغُ **فوراً** (كانَ 20 ثانيةً لكلِّ رسالة)، والحاضرُ
--      يُمهَلُ 20 ثانيةً فيُطوى إن قرأ. ولا رسالةَ تسقطُ بلا إشعار: كانت التهدئةُ (120 ثانية)
--      تُسقِطُ كلَّ رسالةٍ بعدَ إشعارٍ مُرسَل؛ الآنَ تُؤجَّلُ إلى انقضاءِ 30 ثانيةً من الإشعارِ
--      السابقِ وتُطوى معه ما بعدَها.
-- الحالة: منفَّذ فعلياً — 2026-11-20.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/messaging/order-chat-store.ts`
--
-- ## التوافق (لا يكسرُ الإصدارَ السابق)
--   - عمودان على `order_messages` وعمودٌ على `order_message_reads`، كلُّها `null` افتراضاً.
--   - `list_order_messages_page` و`order_chat_own_message_json` و`enqueue_order_chat_notice`
--     تُعادُ بالتواقيعِ نفسِها؛ الحقولُ الجديدةُ إضافةٌ يتجاهلُها العميلُ الأقدم.
--   - الرسالةُ المحذوفةُ تصيرُ `text` بجسمِ «·» — فالقارئُ الأقدمُ يعرضُها نقطةً لا محتوى.
--
-- ## التراجع (آمن)
--   1) شيفرةً: البوّابةُ السابقةُ تعملُ على هذا المخطَّط.
--   2) قاعدةً: `delete from platform_settings where key = 'order_chat_notice_spacing_seconds'`،
--      ثمَّ إعادةُ تطبيقِ الدوالِّ الثلاثِ من `20261119160000` و`20261103150000`، ثمَّ
--      `drop function delete_order_message, post_order_message_reply, touch_order_chat_presence,
--      order_chat_message_view` و`alter table … drop column` للأعمدةِ الثلاثة. المحذوفُ لا يعود
--      (المحوُ مقصود).
-- ============================================================================

alter table order_messages add column if not exists deleted_at timestamptz;
alter table order_messages add column if not exists reply_to_seq bigint;
alter table order_message_reads add column if not exists active_until timestamptz;

comment on column order_messages.deleted_at is
  'WR-53: حذفَها صاحبُها لدى الجميع — المحتوى ممحوٌّ من الصفّ.';
comment on column order_messages.reply_to_seq is
  'WR-53: تسلسلُ الرسالةِ المردودِ عليها في الطلبِ نفسِه.';
comment on column order_message_reads.active_until is
  'WR-53: المستخدمُ أمامَ المحادثةِ حتّى هذا الوقت (نبضُ المقبس) — يحكمُ توقيتَ الإشعار.';

-- إعدادُ الفاصلِ بينَ إشعارَين (يحلُّ محلَّ التهدئةِ التي كانت تُسقِط). المفتاحُ القديمُ
-- `order_chat_notice_cooldown_seconds` يبقى صفُّه ولا يُقرأ (التراجعُ يُعيدُ قراءتَه).
insert into platform_settings (city_id, key, value, value_type, description_ar, is_provisional)
select c.id, 'order_chat_notice_spacing_seconds', '30'::jsonb, 'number',
       'WR-53: أقلُّ فاصلٍ بينَ إشعارَي رسالةٍ للطرفِ نفسِه في الطلب؛ يُؤجِّلُ الإشعارَ ولا يُسقِطُه.',
       false
  from cities c
on conflict (city_id, key) do nothing;

-- ── ١) نافذةُ الحذف ─────────────────────────────────────────────────────────────
create or replace function order_chat_delete_window()
returns interval
language sql
immutable
set search_path = public, pg_temp
as $$ select interval '24 hours' $$;
revoke all on function order_chat_delete_window() from public, anon, authenticated;

-- ── ٢) عرضُ رسالةٍ واحدةٍ لقارئٍ بعينِه ───────────────────────────────────────────
create or replace function order_chat_message_view(p_message_id uuid, p_viewer uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', m.id,
    'seq', m.seq,
    'sender_role', m.sender_role,
    'mine', m.sender_user_id = p_viewer,
    'client_message_id', case when m.sender_user_id = p_viewer then m.client_message_id end,
    'kind', case when m.deleted_at is not null then 'deleted' else m.kind end,
    'payload', case when m.deleted_at is null and m.kind = 'location' then m.payload end,
    'body', case when m.deleted_at is not null then '' else m.body end,
    'created_at', m.created_at,
    'deleted', m.deleted_at is not null,
    'attachment', case when a.id is null or m.deleted_at is not null then null else jsonb_build_object(
      'id', a.id, 'kind', a.kind, 'mime_type', a.mime_type, 'byte_size', a.byte_size,
      'width', a.width, 'height', a.height, 'duration_ms', a.duration_ms,
      'available', a.status = 'ready'
    ) end,
    'reply_to', case when r.id is null or m.deleted_at is not null then null else jsonb_build_object(
      'seq', r.seq,
      'mine', r.sender_user_id = p_viewer,
      'kind', case when r.deleted_at is not null then 'deleted' else r.kind end,
      'body', case
        when r.deleted_at is not null then ''
        when r.kind = 'text' then left(r.body, 120)
        when r.kind = 'location' then coalesce(r.payload ->> 'label', '')
        else ''
      end
    ) end
  )
  from order_messages m
  left join order_chat_attachments a on a.message_id = m.id
  left join order_messages r on r.order_id = m.order_id and r.seq = m.reply_to_seq
  where m.id = p_message_id
$$;

revoke all on function order_chat_message_view(uuid, uuid) from public, anon, authenticated;

create or replace function order_chat_own_message_json(p_message_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select order_chat_message_view(m.id, m.sender_user_id)
    from order_messages m
   where m.id = p_message_id
$$;

-- ── ٣) القراءة: العرضُ الموحَّد، والمحذوفاتُ، ونافذةُ الحذف ─────────────────────────
create or replace function list_order_messages_page(
  p_telegram_id bigint,
  p_order_id uuid,
  p_after_seq bigint,
  p_before_seq bigint,
  p_limit integer default 60
) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_messages jsonb;
  v_min_seq bigint;
  v_has_older boolean := false;
  v_my_read bigint;
  v_their_read bigint;
  v_their_active timestamptz;
  v_last_seq bigint;
  v_unread integer;
  v_counterpart_name text;
  v_counterpart_language text;
  v_my_language text;
  v_deleted jsonb;
begin
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;

  with picked as (
    select * from (
      select m.id, m.seq from order_messages m
       where m.order_id = p_order_id
         and p_before_seq is not null and m.seq < p_before_seq
       order by m.seq desc
       limit v_limit
    ) older
    union all
    select * from (
      select m.id, m.seq from order_messages m
       where m.order_id = p_order_id
         and p_before_seq is null and p_after_seq is null
       order by m.seq desc
       limit v_limit
    ) tail
    union all
    select * from (
      select m.id, m.seq from order_messages m
       where m.order_id = p_order_id
         and p_before_seq is null and p_after_seq is not null
         and m.seq > greatest(p_after_seq, 0)
       order by m.seq
       limit v_limit
    ) newer
  )
  select coalesce(jsonb_agg(order_chat_message_view(p.id, v_party.user_id) order by p.seq), '[]'::jsonb),
         min(p.seq)
    into v_messages, v_min_seq
    from picked p;

  if v_min_seq is not null then
    select exists (select 1 from order_messages o where o.order_id = p_order_id and o.seq < v_min_seq)
      into v_has_older;
  end if;

  -- المحذوفاتُ (أحدثُ 500): العميلُ يُطبِّقُها على ما حمَّلَه قبلاً فلا تبقى نسخةٌ قديمة.
  select coalesce(jsonb_agg(d.seq order by d.seq), '[]'::jsonb) into v_deleted
    from (
      select seq from order_messages
       where order_id = p_order_id and deleted_at is not null
       order by seq desc
       limit 500
    ) d;

  select coalesce(max(seq), 0) into v_last_seq from order_messages where order_id = p_order_id;
  select coalesce(r.last_read_seq, 0) into v_my_read
    from order_message_reads r where r.order_id = p_order_id and r.user_id = v_party.user_id;
  select coalesce(r.last_read_seq, 0), r.active_until into v_their_read, v_their_active
    from order_message_reads r where r.order_id = p_order_id and r.user_id = v_party.counterpart_user_id;
  select count(*) into v_unread from order_messages
   where order_id = p_order_id
     and sender_user_id <> v_party.user_id
     and deleted_at is null
     and seq > coalesce(v_my_read, 0);
  select nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), ''),
         nullif(btrim(coalesce(u.language_code, '')), '')
    into v_counterpart_name, v_counterpart_language
    from users u where u.id = v_party.counterpart_user_id;
  select nullif(btrim(coalesce(u.language_code, '')), '') into v_my_language
    from users u where u.id = v_party.user_id;

  return jsonb_build_object(
    'ok', true,
    'order', jsonb_build_object(
      'id', p_order_id,
      'service', v_party.service,
      'status', v_party.order_status,
      'writable', v_party.writable
    ),
    'my_role', v_party.role,
    'my_language', v_my_language,
    'counterpart', jsonb_build_object(
      'role', case when v_party.role = 'rider' then 'driver' else 'rider' end,
      'first_name', v_counterpart_name,
      'language', v_counterpart_language,
      'active', coalesce(v_their_active > now(), false)
    ),
    'messages', v_messages,
    'has_older', v_has_older,
    'last_seq', v_last_seq,
    'my_last_read_seq', coalesce(v_my_read, 0),
    'counterpart_last_read_seq', coalesce(v_their_read, 0),
    'unread', v_unread,
    'deleted_seqs', v_deleted,
    'delete_window_seconds', extract(epoch from order_chat_delete_window())::integer
  );
end;
$$;

-- ── ٤) الحذفُ لدى الجميع ─────────────────────────────────────────────────────────
create or replace function delete_order_message(
  p_telegram_id bigint,
  p_order_id uuid,
  p_message_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_row order_messages%rowtype;
begin
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));

  select * into v_row from order_messages m
   where m.id = p_message_id and m.order_id = p_order_id
   for update;
  -- رسالةُ غيرِك كأنّها غيرُ موجودة: لا يُفرَّقُ بينَ «ليست لك» و«لا توجد».
  if v_row.id is null or v_row.sender_user_id <> v_party.user_id then
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_NOT_FOUND');
  end if;
  if v_row.deleted_at is not null then
    return jsonb_build_object(
      'ok', true, 'status', 'duplicate', 'seq', v_row.seq,
      'message', order_chat_message_view(v_row.id, v_party.user_id)
    );
  end if;
  if v_row.kind = 'call' or v_row.created_at < now() - order_chat_delete_window() then
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_NOT_DELETABLE');
  end if;

  update order_messages
     set deleted_at = now(), kind = 'text', body = '·', payload = null
   where id = v_row.id;
  -- الملفُّ يُفكُّ عن الرسالة: لا يُقرأُ بعدَها (`authorize…` يربطُ بالرسالة)، وتحذفُه المكنسة.
  update order_chat_attachments set message_id = null where message_id = v_row.id;
  -- إشعارٌ لم يُرسَلْ بعدُ عن هذه الرسالةِ لا يُرسَل.
  update notification_outbox
     set status = 'canceled', updated_at = now()
   where kind = 'order_chat_message'
     and order_id = p_order_id
     and status = 'pending'
     and (payload ->> 'seq') = v_row.seq::text;

  return jsonb_build_object(
    'ok', true, 'status', 'deleted', 'seq', v_row.seq,
    'message', order_chat_message_view(v_row.id, v_party.user_id)
  );
end;
$$;

revoke all on function delete_order_message(bigint, uuid, uuid) from public, anon, authenticated;
grant execute on function delete_order_message(bigint, uuid, uuid) to service_role;

-- ── ٥) الردُّ على رسالة ──────────────────────────────────────────────────────────
create or replace function post_order_message_reply(
  p_telegram_id bigint,
  p_order_id uuid,
  p_client_message_id uuid,
  p_body text,
  p_reply_to_seq bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb;
  v_id uuid;
begin
  v_result := post_order_message_kind(p_telegram_id, p_order_id, p_client_message_id, 'text', p_body, null);
  if coalesce((v_result ->> 'ok')::boolean, false) is not true
     or v_result ->> 'status' <> 'added'
     or p_reply_to_seq is null then
    return v_result;
  end if;
  v_id := (v_result -> 'message' ->> 'id')::uuid;
  -- المردودُ عليه في الطلبِ نفسِه وأقدمُ من الردّ؛ وغيرُه يُهمَلُ ولا يُسقِطُ الرسالة.
  update order_messages m
     set reply_to_seq = p_reply_to_seq
   where m.id = v_id
     and exists (
       select 1 from order_messages r
        where r.order_id = p_order_id and r.seq = p_reply_to_seq and r.seq < m.seq
     );
  return jsonb_set(v_result, '{message}', order_chat_own_message_json(v_id));
end;
$$;

revoke all on function post_order_message_reply(bigint, uuid, uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function post_order_message_reply(bigint, uuid, uuid, text, bigint)
  to service_role;

-- ── ٦) الحضور ────────────────────────────────────────────────────────────────────
create or replace function touch_order_chat_presence(
  p_telegram_id bigint,
  p_order_id uuid,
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
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  insert into order_message_reads (order_id, user_id, city_id, last_read_seq, active_until)
  values (p_order_id, v_party.user_id, v_party.city_id, 0, v_until)
  on conflict (order_id, user_id) do update
    set active_until = excluded.active_until;
  return jsonb_build_object('ok', true, 'active', p_active);
end;
$$;

revoke all on function touch_order_chat_presence(bigint, uuid, boolean)
  from public, anon, authenticated;
grant execute on function touch_order_chat_presence(bigint, uuid, boolean) to service_role;

-- ── ٧) توقيتُ الإشعار: الغائبُ فوراً، ولا رسالةَ تسقط ──────────────────────────────
create or replace function enqueue_order_chat_notice(
  p_order_id uuid,
  p_city_id uuid,
  p_recipient_user_id uuid,
  p_sender_role text,
  p_seq bigint
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- الحاضرُ أمامَ المحادثةِ يُمهَلُ فيُطوى الإشعارُ إن قرأ.
  v_delay integer := greatest(0, least(600, coalesce(
    get_setting_number(p_city_id, 'order_chat_notice_delay_seconds')::integer, 20)));
  -- أقلُّ فاصلٍ بينَ إشعارَين للمتلقّي نفسِه — يُؤجِّلُ ولا يُسقِط.
  v_spacing integer := greatest(0, least(600, coalesce(
    get_setting_number(p_city_id, 'order_chat_notice_spacing_seconds')::integer, 30)));
  v_present boolean;
  v_last_delivered timestamptz;
  v_at timestamptz;
  v_kind text;
  v_body text;
begin
  -- إشعارٌ لم يُرسَل بعدُ يكفي: يقولُ «لديك رسالة جديدة» عن هذه وما قبلَها.
  -- إشعارُ رنينِ المكالمةِ لا يُحسَبُ هنا — لا يحجبُ إشعارَ رسالةٍ أو مكالمةٍ فائتة.
  if exists (
    select 1 from notification_outbox n
     where n.kind = 'order_chat_message'
       and n.order_id = p_order_id
       and n.recipient_user_id = p_recipient_user_id
       and n.status in ('pending', 'sending')
       and coalesce(n.payload ->> 'call', 'false') <> 'true'
  ) then
    return false;
  end if;

  select m.kind, m.body into v_kind, v_body
    from order_messages m where m.order_id = p_order_id and m.seq = p_seq;
  if v_kind = 'call' then
    v_kind := case when v_body = '📞 ✕' then 'call_missed' else 'call' end;
  end if;

  select coalesce(r.active_until > now(), false) into v_present
    from order_message_reads r
   where r.order_id = p_order_id and r.user_id = p_recipient_user_id;

  v_at := now() + make_interval(secs => case
    when v_kind = 'call_missed' then 0
    when coalesce(v_present, false) then v_delay
    else 0
  end);

  if v_kind is distinct from 'call_missed' then
    select max(n.delivered_at) into v_last_delivered
      from notification_outbox n
     where n.kind = 'order_chat_message'
       and n.order_id = p_order_id
       and n.recipient_user_id = p_recipient_user_id
       and n.status = 'delivered'
       and n.delivered_at > now() - make_interval(secs => v_spacing)
       and coalesce(n.payload ->> 'call', 'false') <> 'true';
    if v_last_delivered is not null then
      v_at := greatest(v_at, v_last_delivered + make_interval(secs => v_spacing));
    end if;
  end if;

  insert into notification_outbox (
    city_id, kind, order_id, recipient_user_id, status, next_attempt_at, dedup_key, payload
  ) values (
    p_city_id, 'order_chat_message', p_order_id, p_recipient_user_id, 'pending',
    v_at,
    'order_chat:' || p_order_id::text || ':' || p_recipient_user_id::text || ':' || p_seq::text,
    jsonb_build_object(
      'order_id', p_order_id,
      'seq', p_seq,
      'sender_role', p_sender_role,
      'recipient_role', case when p_sender_role = 'rider' then 'driver' else 'rider' end,
      'message_kind', coalesce(v_kind, 'text')
    )
  )
  on conflict do nothing;
  return found;
end;
$$;
revoke all on function enqueue_order_chat_notice(uuid, uuid, uuid, text, bigint)
  from public, anon, authenticated;
