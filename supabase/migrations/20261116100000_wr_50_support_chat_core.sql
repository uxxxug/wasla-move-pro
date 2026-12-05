-- migration-phase: expand
-- ============================================================================
-- الغرض: محادثةُ الدعمِ المباشرةُ — فريقُ وصلةَ يفتحُ محادثةً مع أيِّ راكبٍ أو كابتنٍ
--   من بوتِ الدعمِ (@channel_wasla_bot): من بطاقةِ تذكرةٍ أو طوارئَ أو تصعيدٍ في
--   القروبِ، أو من البحثِ وقوائمِ غيرِ النشطينَ. رسالةُ الموظّفِ تصلُ المستخدمَ عبرَ
--   بوتِه هو (الراكبُ عبرَ بوتِ العميلِ والكابتنُ عبرَ بوتِ السائقِ)، وردُّه الحرُّ
--   يعودُ إلى الموظّفِ عبرَ بوتِ الدعمِ. طلبُ المالكِ 2026-11-16.
-- الحالة: منفَّذ فعلياً — 2026-11-16.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: packages/infrastructure/support-chat/support-chat-store.ts
--
-- ## ما يُضافُ (توسيعٌ فقط — لا تعديلَ لجدولٍ قائمٍ)
--   1) `support_conversations`: محادثةٌ مفتوحةٌ واحدةٌ لكلِّ مستخدمٍ (فهرسٌ فريدٌ جزئيٌّ
--      في `20261116100100`)، مربوطةٌ اختياريّاً بتذكرةٍ أو بلاغِ طوارئَ أو طلبٍ.
--   2) `support_conversation_messages`: كلُّ رسالةٍ في الاتّجاهَينِ، ومنعُ التكرارِ بمفتاحِ
--      (البوت، رقمُ التحديث) — إعادةُ تيليجرامَ للتحديثِ لا تُرسِلُ الرسالةَ مرّتَين.
--   3) `support_staff_focus`: المحادثةُ التي يكتبُ فيها كلُّ موظّفٍ الآنَ.
--   4) دوالُّ ذرّيّةٌ تحكمُ بالصلاحيةِ داخلَ القاعدةِ (`is_support_actor`)، وتكتبُ أثراً في
--      `audit_log` لكلِّ فتحٍ وإرسالٍ وإغلاق. ورسائلُ المحادثةِ المربوطةِ بتذكرةٍ مفتوحةٍ
--      تُنسَخُ إلى `ticket_messages` فتظهرُ في محادثةِ التذكرةِ داخلَ التطبيقِ أيضاً.
--
-- ## التراجع (آمن)
--   الصورةُ السابقةُ لا تقرأُ الجداولَ ولا الدوالَّ الجديدةَ. العودةُ بالصورةِ وحدَها؛
--   وإزالةُ المخطّطِ عند الحاجةِ: drop function support_chat_* ثمّ drop table للجداولِ الثلاثة.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) الجداول
-- ----------------------------------------------------------------------------
create table if not exists support_conversations (
  id                 uuid primary key default gen_random_uuid(),
  city_id            uuid not null references cities(id),
  user_id            uuid not null references users(id) on delete cascade,
  -- البوتُ الذي تصلُ عبرَه رسائلُ الموظّفِ إلى المستخدمِ.
  audience           text not null check (audience in ('rider', 'driver')),
  ticket_id          uuid references support_tickets(id) on delete set null,
  incident_id        uuid references safety_incidents(id) on delete set null,
  order_id           uuid references orders(id) on delete set null,
  status             text not null default 'open' check (status in ('open', 'closed')),
  closed_reason      text check (closed_reason is null or closed_reason in ('staff', 'idle')),
  opened_by_user_id  uuid references users(id) on delete set null,
  closed_by_user_id  uuid references users(id) on delete set null,
  opened_at          timestamptz not null default now(),
  closed_at          timestamptz,
  last_message_at    timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create or replace trigger support_conversations_set_updated_at
  before update on support_conversations
  for each row execute function set_updated_at();
alter table support_conversations enable row level security;
revoke all on support_conversations from anon, authenticated;

create table if not exists support_conversation_messages (
  id                 uuid primary key default gen_random_uuid(),
  conversation_id    uuid not null references support_conversations(id) on delete cascade,
  city_id            uuid not null references cities(id),
  direction          text not null check (direction in ('staff', 'user')),
  sender_user_id     uuid references users(id) on delete set null,
  body               text not null check (length(btrim(body)) >= 1 and length(body) <= 4000),
  source_bot         text not null check (source_bot in ('support', 'rider', 'driver')),
  telegram_update_id bigint,
  delivery_status    text not null default 'pending'
                       check (delivery_status in ('pending', 'sent', 'failed')),
  created_at         timestamptz not null default now(),
  constraint support_conversation_messages_update_unique unique (source_bot, telegram_update_id)
);
alter table support_conversation_messages enable row level security;
revoke all on support_conversation_messages from anon, authenticated;

create table if not exists support_staff_focus (
  staff_user_id      uuid primary key references users(id) on delete cascade,
  city_id            uuid not null references cities(id),
  conversation_id    uuid references support_conversations(id) on delete set null,
  updated_at         timestamptz not null default now()
);
alter table support_staff_focus enable row level security;
revoke all on support_staff_focus from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2) قراءاتٌ مساعدةٌ (لا كتابةَ فيها)
-- ----------------------------------------------------------------------------

-- آخرُ نشاطٍ معروفٍ للمستخدمِ: للكابتنِ آخرُ موقعٍ أو تبديلِ إتاحةٍ أو إسنادِ طلبٍ،
-- وللراكبِ آخرُ طلبٍ. `null` = لا نشاطَ مسجَّلٌ أصلاً.
create or replace function support_chat_last_activity(p_user_id uuid, p_audience text)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_audience = 'driver' then (
      select greatest(
        d.last_location_at,
        (select max(a.changed_at) from driver_availability a where a.driver_id = d.id),
        (select max(o.matched_at) from orders o where o.assigned_driver_id = d.id)
      )
      from drivers d where d.user_id = p_user_id
    )
    else (
      select max(o.created_at)
      from riders r join orders o on o.rider_id = r.id
      where r.user_id = p_user_id
    )
  end;
$$;

-- بطاقةُ المستخدمِ كما يقرؤها الموظّف.
create or replace function support_chat_user_card(p_user_id uuid, p_audience text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', u.id,
    'full_name', u.full_name,
    'phone', u.phone,
    'username', u.telegram_username,
    'telegram_id', u.telegram_id::text,
    'language', coalesce(u.language_code, 'ar'),
    'role', u.role::text,
    'audience', p_audience,
    'is_blocked', u.is_blocked,
    'joined_at', u.created_at,
    'last_activity', support_chat_last_activity(u.id, p_audience),
    'verification', (select d.verification_status::text from drivers d where d.user_id = u.id),
    'available', (
      select a.is_available from drivers d join driver_availability a on a.driver_id = d.id
      where d.user_id = u.id order by a.changed_at desc nulls last limit 1
    )
  )
  from users u where u.id = p_user_id;
$$;

-- ----------------------------------------------------------------------------
-- 3) فتحُ محادثةٍ (أو استئنافُها) وتركيزُ الموظّفِ عليها
--    p_kind: t=تذكرة · s=بلاغ طوارئ · o=طلب (راكبُه) · u=مستخدم · c=محادثة قائمة
-- ----------------------------------------------------------------------------
create or replace function support_chat_open(
  p_staff_telegram_id bigint,
  p_kind text,
  p_ref text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor jsonb;
  v_staff_id uuid;
  v_user_id uuid;
  v_audience text;
  v_ticket_id uuid;
  v_incident_id uuid;
  v_order_id uuid;
  v_user users%rowtype;
  v_conv support_conversations%rowtype;
  v_created boolean := false;
  v_ticket jsonb;
  v_incident jsonb;
  v_order jsonb;
  v_recent jsonb;
begin
  v_actor := is_support_actor(p_staff_telegram_id);
  if not coalesce((v_actor ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_actor ->> 'error');
  end if;
  v_staff_id := (v_actor ->> 'user_id')::uuid;

  if p_kind not in ('t', 's', 'o', 'u', 'c') then
    return jsonb_build_object('ok', false, 'error', 'TARGET_INVALID');
  end if;
  if p_ref is null
     or p_ref !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'error', 'TARGET_INVALID');
  end if;

  if p_kind = 't' then
    select t.id,
           t.order_id,
           coalesce(dr.user_id, rr.user_id),
           case when t.driver_id is not null then 'driver' else 'rider' end
      into v_ticket_id, v_order_id, v_user_id, v_audience
      from support_tickets t
      left join drivers dr on dr.id = t.driver_id
      left join riders rr on rr.id = t.rider_id
     where t.id = p_ref::uuid;
  elsif p_kind = 's' then
    select i.id, i.order_id, i.reporter_user_id,
           case when i.reporter_role = 'driver' then 'driver' else 'rider' end
      into v_incident_id, v_order_id, v_user_id, v_audience
      from safety_incidents i
     where i.id = p_ref::uuid;
  elsif p_kind = 'o' then
    select o.id, r.user_id, 'rider'
      into v_order_id, v_user_id, v_audience
      from orders o join riders r on r.id = o.rider_id
     where o.id = p_ref::uuid;
  elsif p_kind = 'u' then
    select u.id,
           case when exists (select 1 from drivers d where d.user_id = u.id) then 'driver'
                else 'rider' end
      into v_user_id, v_audience
      from users u
     where u.id = p_ref::uuid;
  else
    select * into v_conv from support_conversations where id = p_ref::uuid;
    if found then
      v_user_id := v_conv.user_id;
      v_audience := v_conv.audience;
      v_ticket_id := v_conv.ticket_id;
      v_incident_id := v_conv.incident_id;
      v_order_id := v_conv.order_id;
    end if;
  end if;

  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'TARGET_NOT_FOUND');
  end if;

  select * into v_user from users where id = v_user_id;
  if not found or v_user.erased_at is not null then
    return jsonb_build_object('ok', false, 'error', 'TARGET_NOT_FOUND');
  end if;
  if v_user.telegram_id is null then
    return jsonb_build_object('ok', false, 'error', 'USER_UNREACHABLE');
  end if;
  if v_user.id = v_staff_id then
    return jsonb_build_object('ok', false, 'error', 'SELF_CHAT');
  end if;

  -- القفلُ على صفِّ المستخدمِ يُسلسِلُ فتحَينِ متزامنَينِ لمستخدمٍ واحدٍ (والفهرسُ الفريدُ
  -- الجزئيُّ حارسٌ ثانٍ).
  perform 1 from users where id = v_user_id for update;

  select * into v_conv
    from support_conversations
   where user_id = v_user_id and status = 'open'
   limit 1;

  if found then
    update support_conversations
       set ticket_id = coalesce(v_ticket_id, ticket_id),
           incident_id = coalesce(v_incident_id, incident_id),
           order_id = coalesce(v_order_id, order_id)
     where id = v_conv.id
     returning * into v_conv;
  else
    insert into support_conversations (
      city_id, user_id, audience, ticket_id, incident_id, order_id, opened_by_user_id
    ) values (
      v_user.city_id, v_user_id, v_audience, v_ticket_id, v_incident_id, v_order_id, v_staff_id
    ) returning * into v_conv;
    v_created := true;
  end if;

  insert into support_staff_focus (staff_user_id, city_id, conversation_id, updated_at)
  values (v_staff_id, v_conv.city_id, v_conv.id, now())
  on conflict (staff_user_id) do update
    set conversation_id = excluded.conversation_id,
        city_id = excluded.city_id,
        updated_at = now();

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (
    v_conv.city_id, v_staff_id, 'support_chat.opened', 'support_conversation', v_conv.id,
    jsonb_build_object('kind', p_kind, 'created', v_created, 'user_id', v_user_id)
  );

  if v_conv.ticket_id is not null then
    select jsonb_build_object(
      'id', t.id, 'reference', t.reference, 'type', t.type::text, 'status', t.status::text,
      'message', t.message, 'created_at', t.created_at
    ) into v_ticket from support_tickets t where t.id = v_conv.ticket_id;
  end if;
  if v_conv.incident_id is not null then
    select jsonb_build_object(
      'id', i.id, 'reason', i.reason, 'status', i.status, 'created_at', i.created_at
    ) into v_incident from safety_incidents i where i.id = v_conv.incident_id;
  end if;
  if v_conv.order_id is not null then
    select jsonb_build_object(
      'id', o.id, 'status', o.status::text, 'service', o.service::text,
      'pickup', o.pickup_label, 'dropoff', o.dropoff_label, 'created_at', o.created_at
    ) into v_order from orders o where o.id = v_conv.order_id;
  end if;

  select coalesce(jsonb_agg(m order by m.created_at), '[]'::jsonb) into v_recent
    from (
      select direction, body, created_at
        from support_conversation_messages
       where conversation_id = v_conv.id
       order by created_at desc
       limit 6
    ) m;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conv.id,
    'created', v_created,
    'opened_at', v_conv.opened_at,
    'user', support_chat_user_card(v_user_id, v_conv.audience),
    'ticket', v_ticket,
    'incident', v_incident,
    'order', v_order,
    'recent', v_recent
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4) رسالةُ الموظّفِ إلى المحادثةِ التي يركّزُ عليها
-- ----------------------------------------------------------------------------
create or replace function support_chat_staff_message(
  p_staff_telegram_id bigint,
  p_body text,
  p_update_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor jsonb;
  v_staff_id uuid;
  v_conv support_conversations%rowtype;
  v_user users%rowtype;
  v_message_id uuid;
  v_existing record;
begin
  v_actor := is_support_actor(p_staff_telegram_id);
  if not coalesce((v_actor ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_actor ->> 'error');
  end if;
  v_staff_id := (v_actor ->> 'user_id')::uuid;

  if p_body is null or length(btrim(p_body)) < 1 or length(p_body) > 4000 then
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_INVALID');
  end if;

  if p_update_id is not null then
    select m.id, m.conversation_id into v_existing
      from support_conversation_messages m
     where m.source_bot = 'support' and m.telegram_update_id = p_update_id;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'message_id', v_existing.id,
                                'conversation_id', v_existing.conversation_id);
    end if;
  end if;

  select c.* into v_conv
    from support_staff_focus f
    join support_conversations c on c.id = f.conversation_id
   where f.staff_user_id = v_staff_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'NO_FOCUS');
  end if;
  if v_conv.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', 'CONVERSATION_CLOSED',
                              'conversation_id', v_conv.id);
  end if;

  select * into v_user from users where id = v_conv.user_id;
  if v_user.telegram_id is null or v_user.erased_at is not null then
    return jsonb_build_object('ok', false, 'error', 'USER_UNREACHABLE');
  end if;

  insert into support_conversation_messages (
    conversation_id, city_id, direction, sender_user_id, body, source_bot, telegram_update_id
  ) values (
    v_conv.id, v_conv.city_id, 'staff', v_staff_id, p_body, 'support', p_update_id
  )
  on conflict (source_bot, telegram_update_id) do nothing
  returning id into v_message_id;
  if v_message_id is null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'conversation_id', v_conv.id);
  end if;

  update support_conversations set last_message_at = now() where id = v_conv.id;

  -- نسخةٌ في محادثةِ التذكرةِ داخلَ التطبيقِ ما دامت التذكرةُ مفتوحة (`DEC-43`).
  if v_conv.ticket_id is not null then
    insert into ticket_messages (ticket_id, city_id, sender_type, sender_telegram_id, message)
    select t.id, t.city_id, 'support', p_staff_telegram_id, left(p_body, 2000)
      from support_tickets t
     where t.id = v_conv.ticket_id and t.status = 'open';
  end if;

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (
    v_conv.city_id, v_staff_id, 'support_chat.message_sent', 'support_conversation', v_conv.id,
    jsonb_build_object('message_id', v_message_id, 'length', length(p_body))
  );

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'message_id', v_message_id,
    'conversation_id', v_conv.id,
    'audience', v_conv.audience,
    'user_telegram_id', v_user.telegram_id::text,
    'user_language', coalesce(v_user.language_code, 'ar'),
    'user_name', v_user.full_name
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5) ردُّ المستخدمِ — من بوتِه إلى المحادثةِ المفتوحةِ معه
--    محادثةٌ خاملةٌ ٧٢ ساعةً تُغلَقُ هنا ولا تخطفُ نصَّه بعدَها.
-- ----------------------------------------------------------------------------
create or replace function support_chat_user_message(
  p_telegram_id bigint,
  p_audience text,
  p_body text,
  p_update_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user users%rowtype;
  v_conv support_conversations%rowtype;
  v_message_id uuid;
  v_staff jsonb;
begin
  if p_audience not in ('rider', 'driver') then
    return jsonb_build_object('ok', false, 'error', 'AUDIENCE_INVALID');
  end if;
  select * into v_user from users where telegram_id = p_telegram_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'NO_CONVERSATION');
  end if;

  select * into v_conv
    from support_conversations
   where user_id = v_user.id and status = 'open' and audience = p_audience
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'NO_CONVERSATION');
  end if;

  if v_conv.last_message_at < now() - interval '72 hours' then
    update support_conversations
       set status = 'closed', closed_reason = 'idle', closed_at = now()
     where id = v_conv.id;
    update support_staff_focus set conversation_id = null, updated_at = now()
     where conversation_id = v_conv.id;
    return jsonb_build_object('ok', false, 'error', 'NO_CONVERSATION');
  end if;

  if p_body is null or length(btrim(p_body)) < 1 then
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_INVALID',
                              'conversation_id', v_conv.id);
  end if;

  insert into support_conversation_messages (
    conversation_id, city_id, direction, sender_user_id, body, source_bot, telegram_update_id
  ) values (
    v_conv.id, v_conv.city_id, 'user', v_user.id, left(p_body, 4000), p_audience, p_update_id
  )
  on conflict (source_bot, telegram_update_id) do nothing
  returning id into v_message_id;
  if v_message_id is null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'conversation_id', v_conv.id);
  end if;

  update support_conversations set last_message_at = now() where id = v_conv.id;

  if v_conv.ticket_id is not null then
    insert into ticket_messages (ticket_id, city_id, sender_type, sender_telegram_id, message)
    select t.id, t.city_id, p_audience, p_telegram_id, left(p_body, 2000)
      from support_tickets t
     where t.id = v_conv.ticket_id and t.status = 'open';
  end if;

  -- من يُبلَّغُ: من فتحَ المحادثةَ، ومن كتبَ فيها، ومن يركّزُ عليها الآنَ — ما دامَ
  -- موظّفاً غيرَ محظورٍ. فإن لم يبقَ أحدٌ فكلُّ المسؤولينَ.
  select coalesce(jsonb_agg(distinct u.telegram_id::text), '[]'::jsonb) into v_staff
    from users u
   where u.role in ('admin', 'support')
     and not u.is_blocked
     and u.telegram_id is not null
     and (
       u.id = v_conv.opened_by_user_id
       or u.id in (select m.sender_user_id from support_conversation_messages m
                    where m.conversation_id = v_conv.id and m.direction = 'staff')
       or u.id in (select f.staff_user_id from support_staff_focus f
                    where f.conversation_id = v_conv.id)
     );
  if v_staff = '[]'::jsonb then
    select coalesce(jsonb_agg(u.telegram_id::text), '[]'::jsonb) into v_staff
      from users u
     where u.role = 'admin' and not u.is_blocked and u.telegram_id is not null;
  end if;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'message_id', v_message_id,
    'conversation_id', v_conv.id,
    'user_name', v_user.full_name,
    'user_phone', v_user.phone,
    'audience', v_conv.audience,
    'staff_telegram_ids', v_staff
  );
end;
$$;

-- حالةُ تسليمِ رسالةٍ بعدَ محاولةِ الإرسالِ عبرَ تيليجرام.
create or replace function support_chat_mark_delivery(p_message_id uuid, p_status text)
returns void
language sql
security definer
set search_path = public
as $$
  update support_conversation_messages
     set delivery_status = p_status
   where id = p_message_id and p_status in ('sent', 'failed');
$$;

-- ----------------------------------------------------------------------------
-- 6) إنهاءُ المحادثة
-- ----------------------------------------------------------------------------
create or replace function support_chat_close(
  p_staff_telegram_id bigint,
  p_conversation_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor jsonb;
  v_staff_id uuid;
  v_conv support_conversations%rowtype;
  v_user users%rowtype;
begin
  v_actor := is_support_actor(p_staff_telegram_id);
  if not coalesce((v_actor ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_actor ->> 'error');
  end if;
  v_staff_id := (v_actor ->> 'user_id')::uuid;

  select * into v_conv from support_conversations where id = p_conversation_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'TARGET_NOT_FOUND');
  end if;
  if v_conv.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', 'CONVERSATION_CLOSED');
  end if;

  update support_conversations
     set status = 'closed', closed_reason = 'staff', closed_at = now(),
         closed_by_user_id = v_staff_id
   where id = v_conv.id;
  update support_staff_focus set conversation_id = null, updated_at = now()
   where conversation_id = v_conv.id;

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (
    v_conv.city_id, v_staff_id, 'support_chat.closed', 'support_conversation', v_conv.id,
    jsonb_build_object('user_id', v_conv.user_id)
  );

  select * into v_user from users where id = v_conv.user_id;
  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conv.id,
    'audience', v_conv.audience,
    'user_telegram_id', v_user.telegram_id::text,
    'user_language', coalesce(v_user.language_code, 'ar'),
    'user_name', v_user.full_name
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7) قراءاتُ الموظّف: المحادثاتُ المفتوحةُ، والبحثُ، وغيرُ النشطين
-- ----------------------------------------------------------------------------
create or replace function support_chat_list_open(p_staff_telegram_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor jsonb;
  v_items jsonb;
  v_focus uuid;
begin
  v_actor := is_support_actor(p_staff_telegram_id);
  if not coalesce((v_actor ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_actor ->> 'error');
  end if;
  select f.conversation_id into v_focus
    from support_staff_focus f where f.staff_user_id = (v_actor ->> 'user_id')::uuid;

  select coalesce(jsonb_agg(x order by x.last_message_at desc), '[]'::jsonb) into v_items
    from (
      select c.id, c.audience, c.last_message_at, u.full_name, u.phone,
             (select m.direction from support_conversation_messages m
               where m.conversation_id = c.id order by m.created_at desc limit 1) as last_direction
        from support_conversations c join users u on u.id = c.user_id
       where c.status = 'open'
       order by c.last_message_at desc
       limit 20
    ) x;
  return jsonb_build_object('ok', true, 'focus', v_focus, 'items', v_items);
end;
$$;

create or replace function support_chat_find_users(p_staff_telegram_id bigint, p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor jsonb;
  v_q text := btrim(coalesce(p_query, ''));
  v_digits text;
  v_phone text;
  v_like text;
  v_items jsonb;
begin
  v_actor := is_support_actor(p_staff_telegram_id);
  if not coalesce((v_actor ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_actor ->> 'error');
  end if;
  if length(v_q) < 2 or length(v_q) > 64 then
    return jsonb_build_object('ok', false, 'error', 'QUERY_INVALID');
  end if;
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  -- 05xxxxxxxx و9665xxxxxxxx يُقارَنانِ بآخرِ تسعةِ أرقامٍ؛ والجزءُ الأقصرُ يُبحَثُ عنه داخلَ الرقم.
  -- ومعرّفُ تيليجرامَ يُقارَنُ بالأرقامِ كاملةً (قد يبلغُ عشرةَ أرقامٍ فأكثر).
  v_phone := case when length(v_digits) >= 9 then right(v_digits, 9) else v_digits end;
  -- محارفُ LIKE في عبارةِ الموظّفِ حرفيّةٌ لا أنماط.
  v_like := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');

  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_items
    from (
      select u.id, u.full_name, u.phone, u.telegram_username as username, u.role::text as role,
             case when exists (select 1 from drivers d where d.user_id = u.id)
                  then 'driver' else 'rider' end as audience
        from users u
       where u.erased_at is null
         and u.telegram_id is not null
         and u.role in ('rider', 'driver')
         and (
           (length(v_phone) >= 6 and regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') like '%' || v_phone || '%')
           or (length(v_digits) >= 5 and u.telegram_id::text = v_digits)
           or lower(coalesce(u.telegram_username, '')) = lower(ltrim(v_q, '@'))
           or (length(v_digits) = 0 and coalesce(u.full_name, '') ilike '%' || v_like || '%')
           or u.id::text = lower(v_q)
         )
       order by u.created_at desc
       limit 10
    ) x;
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;

create or replace function support_chat_inactive_users(
  p_staff_telegram_id bigint,
  p_audience text,
  p_days integer
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor jsonb;
  v_days integer := greatest(1, least(coalesce(p_days, 7), 365));
  v_items jsonb;
  v_total integer;
begin
  v_actor := is_support_actor(p_staff_telegram_id);
  if not coalesce((v_actor ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_actor ->> 'error');
  end if;
  if p_audience not in ('rider', 'driver') then
    return jsonb_build_object('ok', false, 'error', 'AUDIENCE_INVALID');
  end if;

  with candidates as (
    select u.id, u.full_name, u.phone, u.created_at,
           support_chat_last_activity(u.id, p_audience) as last_activity
      from users u
     where u.erased_at is null
       and not u.is_blocked
       and u.telegram_id is not null
       and (
         (p_audience = 'driver' and exists (select 1 from drivers d where d.user_id = u.id))
         or (p_audience = 'rider' and u.role = 'rider'
             and exists (select 1 from riders r where r.user_id = u.id))
       )
  ), stale as (
    select * from candidates
     where coalesce(last_activity, created_at) < now() - make_interval(days => v_days)
  )
  select (select count(*) from stale),
         coalesce((
           select jsonb_agg(s order by s.last_activity asc nulls first)
             from (select * from stale order by last_activity asc nulls first limit 25) s
         ), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object('ok', true, 'days', v_days, 'total', v_total, 'items', v_items);
end;
$$;

-- ----------------------------------------------------------------------------
-- 8) سحبُ التنفيذِ منَ الأدوارِ العامّةِ — الدوالُّ للبوّابةِ (service_role) وحدَها.
-- ----------------------------------------------------------------------------
revoke all on function support_chat_last_activity(uuid, text) from public, anon, authenticated;
revoke all on function support_chat_user_card(uuid, text) from public, anon, authenticated;
revoke all on function support_chat_open(bigint, text, text) from public, anon, authenticated;
revoke all on function support_chat_staff_message(bigint, text, bigint) from public, anon, authenticated;
revoke all on function support_chat_user_message(bigint, text, text, bigint) from public, anon, authenticated;
revoke all on function support_chat_mark_delivery(uuid, text) from public, anon, authenticated;
revoke all on function support_chat_close(bigint, uuid) from public, anon, authenticated;
revoke all on function support_chat_list_open(bigint) from public, anon, authenticated;
revoke all on function support_chat_find_users(bigint, text) from public, anon, authenticated;
revoke all on function support_chat_inactive_users(bigint, text, integer) from public, anon, authenticated;
