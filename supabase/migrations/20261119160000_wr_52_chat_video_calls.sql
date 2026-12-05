-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-52 — «عالمُ المحادثة» بينَ الراكبِ والسائق (ADR 0314). يُضيفُ:
--   ١. نوعَ رسالةٍ `video` (مقطعٌ عبرَ البوّابة، 50 MiB ودقيقتان) ونوعَ `call` (سطرُ سجلِّ
--      مكالمةٍ صوتيّةٍ يُكتَبُ عندَ انتهائِها). القيودُ NOT VALID هنا، والتحقّقُ في
--      `20261119160100`.
--   ٢. جدولَ `order_calls` لمكالمةِ الصوتِ داخلَ التطبيق: رنينٌ ⇒ نشطةٌ ⇒ منتهية،
--      ومكالمةٌ حيّةٌ واحدةٌ للطلب (فهرسٌ فريدٌ جزئيٌّ في `20261119160200`).
--   ٣. دوالَّ المكالمةِ للبوّابةِ وحدَها: بدءٌ، وردٌّ، وإنهاءٌ، وقراءةُ الحيّة — كلُّها بحكمِ
--      `order_chat_party` نفسِه (طرفا الطلبِ في نافذةِ الكتابة).
--   ٤. إشعارَ تيليجرامَ بنوعِ الرسالة: `enqueue_order_chat_notice` تكتبُ `message_kind` في
--      الحمولة (صورة/صوت/فيديو/موقع/مكالمة فائتة) فيقولُ الإشعارُ ما وصلَ دونَ نصِّه، ويُستثنى
--      إشعارُ الرنينِ من التجميعِ والتهدئةِ فلا يحجبُ إشعارَ رسالةٍ بعدَه.
-- الحالة: منفَّذ فعلياً — 2026-11-19.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/messaging/order-chat-store.ts` ·
--   `packages/infrastructure/messaging/order-call-store.ts`
--
-- ## التوافق (لا يكسرُ الإصدارَ السابق)
--   - `post_order_message_kind` و`reserve_order_chat_attachment` و`enqueue_order_chat_notice`
--     تُعادُ بالتواقيعِ والمردودِ نفسِها؛ الفروعُ القائمةُ حرفيّاً كما كانت.
--   - `list_order_messages` (القارئُ الأقدم) تُعيدُ ما لا تعرفُه `text` بجسمِه الرمزيّ
--     (🎬 / 📞 …) — كما في WR-34.
--
-- ## سلامةُ البيانات
--   جدولٌ جديدٌ فارغ؛ لا صفَّ قائمٌ يتغيّر. القيودُ الموسَّعةُ على `order_messages` و
--   `order_chat_attachments` NOT VALID، وكلُّ صفٍّ قائمٍ يَصِحُّ فيها (توسيعٌ لا تضييق).
--
-- ## التراجع (آمن)
--   1) شيفرةً: البوّابةُ السابقةُ تعملُ على هذا المخطَّط (لا تُرسِلُ `video` ولا تبدأُ مكالمة).
--   2) مخطَّطاً:
--        update order_messages set kind = 'text', payload = null where kind in ('video','call');
--        drop function if exists start_order_call(bigint, uuid);
--        drop function if exists answer_order_call(bigint, uuid, uuid);
--        drop function if exists end_order_call(bigint, uuid, uuid, text);
--        drop function if exists get_order_call(bigint, uuid);
--        drop function if exists order_call_expire(uuid);
--        drop function if exists order_call_json(uuid, uuid);
--        drop table if exists order_calls;
--        -- ثمَّ إعادةُ القيودِ والدوالِّ الثلاثِ من `20261103150000` و`20261012150000`.
-- ============================================================================

-- ── ١) قيودُ الرسالةِ والمرفق (توسيعٌ NOT VALID) ─────────────────────────────────
do $$
begin
  alter table order_messages drop constraint if exists order_messages_kind_check;
  alter table order_messages add constraint order_messages_kind_check
    check (kind in ('text', 'location', 'image', 'voice', 'video', 'call')) not valid;

  alter table order_messages drop constraint if exists order_messages_media_payload_check;
  alter table order_messages add constraint order_messages_media_payload_check
    check (
      kind not in ('image', 'voice', 'video')
      or (payload is not null and jsonb_typeof(payload -> 'attachment_id') = 'string')
    ) not valid;

  alter table order_chat_attachments drop constraint if exists order_chat_attachments_kind_check;
  alter table order_chat_attachments add constraint order_chat_attachments_kind_check
    check (kind in ('image', 'voice', 'video')) not valid;

  alter table order_chat_attachments drop constraint if exists order_chat_attachments_mime_check;
  alter table order_chat_attachments add constraint order_chat_attachments_mime_check
    check (
      (kind = 'image' and mime_type in ('image/jpeg', 'image/png', 'image/webp'))
      or (kind = 'voice' and mime_type in ('audio/webm', 'audio/mp4', 'audio/ogg'))
      or (kind = 'video' and mime_type in ('video/mp4', 'video/webm', 'video/quicktime'))
    ) not valid;

  alter table order_chat_attachments drop constraint if exists order_chat_attachments_size_check;
  alter table order_chat_attachments add constraint order_chat_attachments_size_check
    check (
      byte_size >= 1
      and byte_size <= case when kind = 'video' then 52428800 else 5242880 end
    ) not valid;

  if not exists (select 1 from pg_constraint
                  where conrelid = 'order_chat_attachments'::regclass
                    and conname = 'order_chat_attachments_video_duration_check') then
    alter table order_chat_attachments add constraint order_chat_attachments_video_duration_check
      check (kind <> 'video' or (duration_ms >= 300 and duration_ms <= 120000)) not valid;
  end if;
end;
$$;

-- ── ٢) المكالمة ──────────────────────────────────────────────────────────────────
create table if not exists order_calls (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references orders(id) on delete cascade,
  city_id         uuid not null references cities(id),
  caller_user_id  uuid references users(id) on delete set null,
  callee_user_id  uuid references users(id) on delete set null,
  caller_role     text not null check (caller_role in ('rider', 'driver')),
  state           text not null default 'ringing' check (state in ('ringing', 'active', 'ended')),
  outcome         text check (outcome in ('completed', 'missed', 'declined', 'failed')),
  created_at      timestamptz not null default now(),
  answered_at     timestamptz,
  ended_at        timestamptz,
  message_id      uuid references order_messages(id) on delete set null,
  constraint order_calls_ended_check check ((state = 'ended') = (outcome is not null and ended_at is not null)),
  constraint order_calls_answered_check check (state <> 'active' or answered_at is not null)
);

alter table order_calls enable row level security;
revoke all on table order_calls from public, anon, authenticated;

comment on table order_calls is
  'WR-52 (ADR 0314): مكالمةٌ صوتيّةٌ بينَ طرفَي الطلبِ داخلَ التطبيق (WebRTC عبرَ TURN، لا رقمَ هاتفٍ يُكشَف). لا صوتَ يُخزَّن: الصفُّ حالةٌ وتوقيتاتٌ فقط.';

/** الرنينُ ينتهي بعدَ 45 ثانية، والنشطةُ بعدَ ساعتين (سقفٌ للعالقة). */
create or replace function order_call_ring_seconds()
returns integer language sql immutable set search_path = public, pg_temp as $$ select 45 $$;
revoke all on function order_call_ring_seconds() from public, anon, authenticated;

/** مكالمةٌ بعينِ قارئِها. */
create or replace function order_call_json(p_call_id uuid, p_viewer uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', c.id,
    'state', c.state,
    'outcome', c.outcome,
    'caller_role', c.caller_role,
    'outgoing', c.caller_user_id = p_viewer,
    'created_at', c.created_at,
    'answered_at', c.answered_at,
    'ended_at', c.ended_at,
    'ring_seconds', order_call_ring_seconds()
  )
  from order_calls c where c.id = p_call_id
$$;
revoke all on function order_call_json(uuid, uuid) from public, anon, authenticated;

/**
 * إنهاءُ مكالمةٍ وكتابةُ سطرِها في المحادثة — داخليّةٌ، تحتَ قفلِ الطلب.
 * الجسمُ رمزيٌّ محايدُ اللغة: `📞 m:ss` للمكتملة، `📞 ✕` للفائتة، `📞 ⊘` للمرفوضة، `📞 !` للمتعثّرة.
 * المُرسِلُ = المتّصل. والفائتةُ وحدَها تُشعِرُ المتلقّي في تيليجرام.
 */
create or replace function order_call_finish(p_call_id uuid, p_outcome text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_call order_calls%rowtype;
  v_seconds integer;
  v_body text;
  v_message order_messages%rowtype;
begin
  select * into v_call from order_calls where id = p_call_id for update;
  if v_call.id is null or v_call.state = 'ended' then
    return;
  end if;
  update order_calls
     set state = 'ended', outcome = p_outcome, ended_at = now()
   where id = p_call_id;

  -- إشعارُ الرنينِ الذي لم يُرسَل بعدُ لا يُرسَلُ بعدَ انتهاءِ المكالمة.
  update notification_outbox
     set status = 'canceled', updated_at = now()
   where dedup_key = 'order_call:' || p_call_id::text and status = 'pending';

  if v_call.caller_user_id is null then
    return;
  end if;
  if p_outcome = 'completed' then
    v_seconds := greatest(0, extract(epoch from (now() - coalesce(v_call.answered_at, now())))::integer);
    v_body := '📞 ' || (v_seconds / 60)::text || ':' || lpad((v_seconds % 60)::text, 2, '0');
  elsif p_outcome = 'declined' then
    v_body := '📞 ⊘';
  elsif p_outcome = 'failed' then
    v_body := '📞 !';
  else
    v_body := '📞 ✕';
  end if;

  insert into order_messages (
    order_id, city_id, sender_user_id, sender_role, client_message_id, body, kind, payload
  ) values (
    v_call.order_id, v_call.city_id, v_call.caller_user_id, v_call.caller_role, v_call.id, v_body,
    'call', null
  )
  on conflict (order_id, sender_user_id, client_message_id) do nothing
  returning * into v_message;
  if v_message.id is null then
    return;
  end if;
  update order_calls set message_id = v_message.id where id = p_call_id;

  insert into order_message_reads (order_id, user_id, city_id, last_read_seq)
  values (v_call.order_id, v_call.caller_user_id, v_call.city_id, v_message.seq)
  on conflict (order_id, user_id) do update
    set last_read_seq = greatest(order_message_reads.last_read_seq, excluded.last_read_seq),
        updated_at = now();

  if p_outcome = 'missed' and v_call.callee_user_id is not null then
    perform enqueue_order_chat_notice(
      v_call.order_id, v_call.city_id, v_call.callee_user_id, v_call.caller_role, v_message.seq
    );
  end if;
end;
$$;
revoke all on function order_call_finish(uuid, text) from public, anon, authenticated;

/** المهلةُ الكسولة: رنينٌ تجاوزَ مهلتَه ⇒ فائتة، ونشطةٌ عالقةٌ ⇒ منتهية. */
create or replace function order_call_expire(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_call order_calls%rowtype;
begin
  for v_call in
    select * from order_calls c
     where c.order_id = p_order_id
       and ((c.state = 'ringing'
             and c.created_at < now() - make_interval(secs => order_call_ring_seconds()))
         or (c.state = 'active' and c.answered_at < now() - interval '2 hours'))
  loop
    perform order_call_finish(v_call.id, case when v_call.state = 'ringing' then 'missed' else 'completed' end);
  end loop;
end;
$$;
revoke all on function order_call_expire(uuid) from public, anon, authenticated;

/**
 * بدءُ مكالمة. مكالمةٌ حيّةٌ قائمةٌ ⇒ إن كانت ترنُّ **لي** فهي `incoming` (اتّصلَ الطرفانِ معاً:
 * يُجابُ الأسبقُ)، وإلّا `CALL_BUSY`. والرنينُ يُشعِرُ المتلقّي في تيليجرامَ فوراً (بلا تأخير).
 */
create or replace function start_order_call(p_telegram_id bigint, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_live order_calls%rowtype;
  v_id uuid;
  v_next_seq bigint;
begin
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  if not v_party.writable or v_party.counterpart_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_CLOSED');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));
  perform order_call_expire(p_order_id);

  select * into v_live from order_calls c
   where c.order_id = p_order_id and c.state in ('ringing', 'active');
  if v_live.id is not null then
    if v_live.state = 'ringing' and v_live.callee_user_id = v_party.user_id then
      return jsonb_build_object('ok', true, 'status', 'incoming',
        'call', order_call_json(v_live.id, v_party.user_id));
    end if;
    return jsonb_build_object('ok', false, 'error', 'CALL_BUSY',
      'call', order_call_json(v_live.id, v_party.user_id));
  end if;

  v_id := gen_random_uuid();
  insert into order_calls (id, order_id, city_id, caller_user_id, callee_user_id, caller_role)
  values (v_id, p_order_id, v_party.city_id, v_party.user_id, v_party.counterpart_user_id, v_party.role);

  -- تسلسلٌ فوقَ آخرِ رسالة: قراءةُ ما قبلَه لا تُسقِطُ الإشعار، وفتحُ المحادثةِ بعدَ رسالةٍ أحدثَ يُسقِطُه.
  select coalesce(max(m.seq), 0) + 1 into v_next_seq from order_messages m where m.order_id = p_order_id;
  insert into notification_outbox (
    city_id, kind, order_id, recipient_user_id, status, next_attempt_at, dedup_key, payload
  ) values (
    v_party.city_id, 'order_chat_message', p_order_id, v_party.counterpart_user_id, 'pending', now(),
    'order_call:' || v_id::text,
    jsonb_build_object(
      'order_id', p_order_id,
      'seq', v_next_seq,
      'sender_role', v_party.role,
      'recipient_role', case when v_party.role = 'rider' then 'driver' else 'rider' end,
      'message_kind', 'call_ringing',
      'call', true,
      'call_id', v_id
    )
  )
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'status', 'started', 'call', order_call_json(v_id, v_party.user_id));
end;
$$;
revoke all on function start_order_call(bigint, uuid) from public, anon, authenticated;
grant execute on function start_order_call(bigint, uuid) to service_role;

/** الردُّ: المتلقّي وحدَه، والمكالمةُ ما زالت ترنّ. */
create or replace function answer_order_call(p_telegram_id bigint, p_order_id uuid, p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_call order_calls%rowtype;
begin
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));
  perform order_call_expire(p_order_id);
  select * into v_call from order_calls c where c.id = p_call_id and c.order_id = p_order_id;
  if v_call.id is null or v_call.callee_user_id is distinct from v_party.user_id then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;
  if v_call.state <> 'ringing' then
    return jsonb_build_object('ok', false, 'error', 'CALL_ENDED',
      'call', order_call_json(v_call.id, v_party.user_id));
  end if;
  update order_calls set state = 'active', answered_at = now() where id = v_call.id;
  update notification_outbox
     set status = 'canceled', updated_at = now()
   where dedup_key = 'order_call:' || v_call.id::text and status = 'pending';
  return jsonb_build_object('ok', true, 'status', 'active', 'call', order_call_json(v_call.id, v_party.user_id));
end;
$$;
revoke all on function answer_order_call(bigint, uuid, uuid) from public, anon, authenticated;
grant execute on function answer_order_call(bigint, uuid, uuid) to service_role;

/**
 * الإنهاء — أيُّ الطرفَين. `p_reason`: `hangup` | `decline` | `cancel` | `timeout` | `failed`.
 * الرنينُ: رفضُ المتلقّي ⇒ `declined`، وإلغاءُ المتّصلِ أو المهلةُ ⇒ `missed`، والتعثّرُ ⇒ `failed`.
 * النشطةُ ⇒ `completed` بمدّتِها. والمنتهيةُ أصلاً تُعادُ كما هي (إعادةُ المحاولةِ آمنة).
 */
create or replace function end_order_call(
  p_telegram_id bigint,
  p_order_id uuid,
  p_call_id uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_call order_calls%rowtype;
  v_outcome text;
begin
  if p_reason is null or p_reason not in ('hangup', 'decline', 'cancel', 'timeout', 'failed') then
    return jsonb_build_object('ok', false, 'error', 'CALL_REASON_INVALID');
  end if;
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));
  select * into v_call from order_calls c where c.id = p_call_id and c.order_id = p_order_id;
  if v_call.id is null
     or (v_call.caller_user_id is distinct from v_party.user_id
         and v_call.callee_user_id is distinct from v_party.user_id) then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;
  if v_call.state <> 'ended' then
    if v_call.state = 'active' then
      v_outcome := 'completed';
    elsif p_reason = 'failed' then
      v_outcome := 'failed';
    elsif p_reason = 'decline' and v_call.callee_user_id = v_party.user_id then
      v_outcome := 'declined';
    else
      v_outcome := 'missed';
    end if;
    perform order_call_finish(v_call.id, v_outcome);
  end if;
  return jsonb_build_object('ok', true, 'status', 'ended', 'call', order_call_json(v_call.id, v_party.user_id));
end;
$$;
revoke all on function end_order_call(bigint, uuid, uuid, text) from public, anon, authenticated;
grant execute on function end_order_call(bigint, uuid, uuid, text) to service_role;

/** المكالمةُ الحيّةُ للطلب (أو `null`) — يقرؤها العميلُ عندَ الفتحِ وعندَ إشارةِ القناة. */
create or replace function get_order_call(p_telegram_id bigint, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_live uuid;
begin
  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));
  perform order_call_expire(p_order_id);
  select c.id into v_live from order_calls c
   where c.order_id = p_order_id and c.state in ('ringing', 'active')
   order by c.created_at desc limit 1;
  return jsonb_build_object('ok', true, 'my_role', v_party.role,
    'call', case when v_live is null then null else order_call_json(v_live, v_party.user_id) end);
end;
$$;
revoke all on function get_order_call(bigint, uuid) from public, anon, authenticated;
grant execute on function get_order_call(bigint, uuid) to service_role;

-- ── ٣) حجزُ المرفقِ بفرعِ الفيديو (الفرعانِ القائمانِ حرفيّاً) ─────────────────────
create or replace function reserve_order_chat_attachment(
  p_telegram_id bigint,
  p_order_id uuid,
  p_client_message_id uuid,
  p_kind text,
  p_mime_type text,
  p_byte_size integer,
  p_width integer,
  p_height integer,
  p_duration_ms integer
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_existing order_chat_attachments%rowtype;
  v_message order_messages%rowtype;
  v_id uuid;
  v_count integer;
begin
  if p_client_message_id is null then
    return jsonb_build_object('ok', false, 'error', 'CLIENT_ID_INVALID');
  end if;
  if p_kind is null or p_kind not in ('image', 'voice', 'video')
     or p_byte_size is null or p_byte_size < 1
     or p_byte_size > (case when p_kind = 'video' then 52428800 else 5242880 end)
     or (p_kind = 'image' and (p_mime_type is null
           or p_mime_type not in ('image/jpeg', 'image/png', 'image/webp')
           or p_width is null or p_height is null
           or p_width not between 1 and 10000 or p_height not between 1 and 10000))
     or (p_kind = 'voice' and (p_mime_type is null
           or p_mime_type not in ('audio/webm', 'audio/mp4', 'audio/ogg')
           or p_duration_ms is null or p_duration_ms not between 300 and 120000))
     or (p_kind = 'video' and (p_mime_type is null
           or p_mime_type not in ('video/mp4', 'video/webm', 'video/quicktime')
           or p_duration_ms is null or p_duration_ms not between 300 and 120000)) then
    return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
  end if;

  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  if not v_party.writable then
    return jsonb_build_object('ok', false, 'error', 'CHAT_CLOSED');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));

  select * into v_message from order_messages m
   where m.order_id = p_order_id
     and m.sender_user_id = v_party.user_id
     and m.client_message_id = p_client_message_id;
  if found then
    return jsonb_build_object(
      'ok', true, 'status', 'duplicate', 'message', order_chat_own_message_json(v_message.id)
    );
  end if;

  select * into v_existing from order_chat_attachments a
   where a.order_id = p_order_id
     and a.uploader_user_id = v_party.user_id
     and a.client_message_id = p_client_message_id
   for update;
  if found then
    if v_existing.status <> 'pending' or v_existing.kind <> p_kind then
      return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
    end if;
    update order_chat_attachments
       set mime_type = p_mime_type,
           byte_size = p_byte_size,
           width = case when p_kind = 'image' then p_width end,
           height = case when p_kind = 'image' then p_height end,
           duration_ms = case when p_kind in ('voice', 'video') then p_duration_ms end,
           created_at = now()
     where id = v_existing.id;
    return jsonb_build_object(
      'ok', true, 'status', 'reserved',
      'attachment_id', v_existing.id, 'object_path', v_existing.object_path
    );
  end if;

  select count(*) into v_count from order_chat_attachments a
   where a.order_id = p_order_id
     and a.uploader_user_id = v_party.user_id
     and a.status <> 'deleted';
  if v_count >= order_chat_media_quota() then
    return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_QUOTA');
  end if;

  v_id := gen_random_uuid();
  insert into order_chat_attachments (
    id, order_id, city_id, uploader_user_id, client_message_id, kind, mime_type, byte_size,
    width, height, duration_ms, object_path
  ) values (
    v_id, p_order_id, v_party.city_id, v_party.user_id, p_client_message_id, p_kind, p_mime_type,
    p_byte_size,
    case when p_kind = 'image' then p_width end,
    case when p_kind = 'image' then p_height end,
    case when p_kind in ('voice', 'video') then p_duration_ms end,
    'orders/' || p_order_id::text || '/' || v_id::text
  );

  return jsonb_build_object(
    'ok', true, 'status', 'reserved',
    'attachment_id', v_id, 'object_path', 'orders/' || p_order_id::text || '/' || v_id::text
  );
end;
$$;

revoke all on function reserve_order_chat_attachment(bigint, uuid, uuid, text, text, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function reserve_order_chat_attachment(bigint, uuid, uuid, text, text, integer, integer, integer, integer)
  to service_role;

-- ── ٤) الإرسالُ بنوعٍ — فرعُ `video` كفرعَي الصورةِ والصوت ─────────────────────────
create or replace function post_order_message_kind(
  p_telegram_id bigint,
  p_order_id uuid,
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
  v_row order_messages%rowtype;
  v_status text := 'added';
  v_kind text := coalesce(p_kind, 'text');
  v_body text := p_body;
  v_payload jsonb := null;
  v_lat numeric;
  v_lng numeric;
  v_accuracy numeric;
  v_label text;
  v_attachment_id uuid;
  v_attachment order_chat_attachments%rowtype;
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
  elsif v_kind in ('image', 'voice', 'video') then
    if p_payload is null
       or jsonb_typeof(p_payload -> 'attachment_id') is distinct from 'string'
       or (p_payload ->> 'attachment_id') !~ '^[0-9a-fA-F-]{36}$' then
      return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
    end if;
    v_attachment_id := (p_payload ->> 'attachment_id')::uuid;
    -- جسمٌ رمزيٌّ محايدُ اللغة: يقرؤه عميلٌ أقدمُ نصّاً، ولا يُرسَلُ للترجمة (ليسَ `text`).
    v_body := case v_kind when 'image' then '📷' when 'video' then '🎬' else '🎤' end;
  else
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_KIND_INVALID');
  end if;

  select * into v_party from order_chat_party(p_telegram_id, p_order_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  if not v_party.writable then
    return jsonb_build_object('ok', false, 'error', 'CHAT_CLOSED');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('order_chat:' || p_order_id::text, 0));

  if v_attachment_id is not null then
    select * into v_row from order_messages m
     where m.order_id = p_order_id
       and m.sender_user_id = v_party.user_id
       and m.client_message_id = p_client_message_id;
    if v_row.id is null then
      select * into v_attachment from order_chat_attachments a
       where a.id = v_attachment_id
         and a.order_id = p_order_id
         and a.uploader_user_id = v_party.user_id
         and a.client_message_id = p_client_message_id
         and a.kind = v_kind
         and a.status = 'pending'
       for update;
      if v_attachment.id is null then
        return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
      end if;
      v_payload := jsonb_build_object('attachment_id', v_attachment.id);
    end if;
  end if;

  if v_row.id is null then
    insert into order_messages (
      order_id, city_id, sender_user_id, sender_role, client_message_id, body, kind, payload
    )
    values (
      p_order_id, v_party.city_id, v_party.user_id, v_party.role, p_client_message_id, v_body,
      v_kind, v_payload
    )
    on conflict (order_id, sender_user_id, client_message_id) do nothing
    returning * into v_row;
  end if;

  if v_row.id is null or (v_attachment_id is not null and v_attachment.id is null) then
    v_status := 'duplicate';
    select * into v_row from order_messages m
     where m.order_id = p_order_id
       and m.sender_user_id = v_party.user_id
       and m.client_message_id = p_client_message_id;
  elsif v_attachment.id is not null then
    update order_chat_attachments
       set status = 'ready', message_id = v_row.id, ready_at = now()
     where id = v_attachment.id;
  end if;

  if v_status = 'added' and v_party.counterpart_user_id is not null then
    perform enqueue_order_chat_notice(
      p_order_id, v_party.city_id, v_party.counterpart_user_id, v_party.role, v_row.seq
    );
  end if;

  insert into order_message_reads (order_id, user_id, city_id, last_read_seq)
  values (p_order_id, v_party.user_id, v_party.city_id, v_row.seq)
  on conflict (order_id, user_id) do update
    set last_read_seq = greatest(order_message_reads.last_read_seq, excluded.last_read_seq),
        updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'status', v_status,
    'message', order_chat_own_message_json(v_row.id)
  );
end;
$$;

revoke all on function post_order_message_kind(bigint, uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function post_order_message_kind(bigint, uuid, uuid, text, text, jsonb)
  to service_role;

-- ── ٥) إيداعُ الإشعارِ بنوعِ الرسالة ─────────────────────────────────────────────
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
  v_delay integer := greatest(0, least(600, coalesce(
    get_setting_number(p_city_id, 'order_chat_notice_delay_seconds')::integer, 20)));
  v_cooldown integer := greatest(0, least(3600, coalesce(
    get_setting_number(p_city_id, 'order_chat_notice_cooldown_seconds')::integer, 120)));
  v_kind text;
  v_body text;
begin
  -- تنبيهٌ لم يُرسَل بعدُ يكفي: يقولُ «لديك رسالة جديدة» عن هذه وما قبلَها.
  -- `WR-52`: إشعارُ رنينِ المكالمةِ لا يُحسَبُ هنا — لا يحجبُ إشعارَ رسالةٍ أو مكالمةٍ فائتة.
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
  if exists (
    select 1 from notification_outbox n
     where n.kind = 'order_chat_message'
       and n.order_id = p_order_id
       and n.recipient_user_id = p_recipient_user_id
       and n.status = 'delivered'
       and n.delivered_at > now() - make_interval(secs => v_cooldown)
       and coalesce(n.payload ->> 'call', 'false') <> 'true'
  ) then
    return false;
  end if;

  select m.kind, m.body into v_kind, v_body
    from order_messages m where m.order_id = p_order_id and m.seq = p_seq;
  if v_kind = 'call' then
    v_kind := case when v_body = '📞 ✕' then 'call_missed' else 'call' end;
  end if;

  insert into notification_outbox (
    city_id, kind, order_id, recipient_user_id, status, next_attempt_at, dedup_key, payload
  ) values (
    p_city_id, 'order_chat_message', p_order_id, p_recipient_user_id, 'pending',
    -- المكالمةُ الفائتةُ تُبلَّغُ فوراً: لا معنى لانتظارِ أن يقرأَها في التطبيق.
    now() + make_interval(secs => case when v_kind = 'call_missed' then 0 else v_delay end),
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
