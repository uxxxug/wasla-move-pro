-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-55 — السائقون المفضّلون والمحادثةُ المباشرة (ADR 0317 · طلبُ المالك 2026-11-20).
--   ١. `direct_threads`: علاقةٌ واحدةٌ بينَ راكبٍ وسائقٍ سبقَ أن جمعَهما طلب. فيها «المفضّلة»
--      (`rider_favorite_at`) وإعداداتُ الطرفين وموضعا القراءةِ والحضور.
--   ٢. `direct_messages`: رسائلُ المحادثةِ المباشرة (نصٌّ وموقعٌ وسطرُ مكالمة) بالشكلِ نفسِه
--      الذي تُعيدُه دوالُّ محادثةِ الطلب، فتعملُ واجهةُ المحادثةِ نفسُها بلا نسخةٍ ثانية.
--   ٣. `direct_calls`: مكالمةٌ صوتيّةٌ داخلَ التطبيقِ بالحكمِ نفسِه (WebRTC عبرَ TURN).
--   ٤. حكمُ الإذنِ (`direct_chat_party`):
--      - السائقُ لا يبدأُ محادثةً أبداً: يكتبُ بعدَ أن يبدأَها الراكب، ثمَّ
--          أ) دائماً إن كانَ الراكبُ يسمحُ له (`rider_allows_driver_anytime`، الافتراض)،
--          ب) أو خلالَ 30 دقيقةً من آخرِ رسالةٍ للراكب (المحادثةُ جارية)،
--          ج) أو ما دامَ «السائقُ في الطريق» مفعّلاً (`on_the_way_until`، ساعتان).
--      - الراكبُ يكتبُ دائماً، إلّا إذا كانَ السائقُ غيرَ متاحٍ وقد اختارَ ألّا يستقبلَ رسائلَ
--        هذا الراكبِ وهو غيرُ متاح (`driver_accepts_offline = false`).
--      - المكالمةُ بالحكمِ نفسِه.
--   ٥. الإشعار: نوعُ `order_chat_message` نفسُه، `order_id` = الطلبُ المرجعيّ، والحمولةُ تحملُ
--      `direct_thread_id`؛ و`claim_notification_delivery` يقرأُ موضعَ القراءةِ من `direct_threads`
--      لهذه الحمولةِ ويضعُ `order_status = 'direct'` فلا يُسقِطُها المعالجُ كطلبٍ منتهٍ.
-- الحالة: منفَّذ فعلياً — 2026-11-20.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/messaging/direct-chat-store.ts` ·
--   `packages/infrastructure/messaging/order-chat-store.ts` (أسماءُ الدوالِّ مُمرَّرة) ·
--   `packages/infrastructure/messaging/order-call-store.ts`
--
-- ## التوافق (لا يكسرُ الإصدارَ السابق)
--   - ثلاثةُ جداولَ جديدةٌ فارغة ودوالُّ جديدة؛ لا عمودَ يتغيّرُ في جدولٍ قائم.
--   - `claim_notification_delivery` تُعادُ حرفاً عن `20261104120000` (WR-42) ولا يزيدُ فيها إلّا
--     فرعُ `direct_thread_id` داخلَ `order_chat_message`. الحمولةُ بلا هذا المفتاحِ كما كانت.
--
-- ## التراجع (آمن)
--   1) شيفرةً: البوّابةُ السابقةُ لا تقرأُ هذه الجداول.
--   2) قاعدةً: إعادةُ `claim_notification_delivery` من `20261104120000`، ثمَّ
--      `drop table direct_calls, direct_messages, direct_threads cascade` والدوالِّ الجديدة.
-- ============================================================================

-- ── ١) الجداول ──────────────────────────────────────────────────────────────────
create table if not exists direct_threads (
  id                          uuid primary key default gen_random_uuid(),
  city_id                     uuid not null references cities(id),
  rider_user_id               uuid not null references users(id) on delete cascade,
  driver_id                   uuid not null references drivers(id) on delete cascade,
  driver_user_id              uuid not null references users(id) on delete cascade,
  anchor_order_id             uuid not null references orders(id) on delete cascade,
  rider_favorite_at           timestamptz,
  started_at                  timestamptz,
  rider_last_message_at       timestamptz,
  last_message_at             timestamptz,
  rider_allows_driver_anytime boolean not null default true,
  on_the_way_until            timestamptz,
  driver_accepts_offline      boolean not null default true,
  rider_last_read_seq         bigint not null default 0,
  driver_last_read_seq        bigint not null default 0,
  rider_active_until          timestamptz,
  driver_active_until         timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  constraint direct_threads_pair_unique unique (rider_user_id, driver_id),
  constraint direct_threads_distinct_parties check (rider_user_id <> driver_user_id)
);

alter table direct_threads enable row level security;
revoke all on table direct_threads from public, anon, authenticated;

comment on table direct_threads is
  'WR-55 (ADR 0317): علاقةُ راكبٍ وسائقٍ جمعَهما طلب — المفضّلةُ وإعداداتُ المراسلةِ وموضعا القراءة.';

create table if not exists direct_messages (
  id                uuid primary key default gen_random_uuid(),
  thread_id         uuid not null references direct_threads(id) on delete cascade,
  city_id           uuid not null references cities(id),
  seq               bigint generated always as identity,
  sender_user_id    uuid not null references users(id) on delete cascade,
  sender_role       text not null check (sender_role in ('rider', 'driver')),
  client_message_id uuid not null,
  kind              text not null default 'text' check (kind in ('text', 'location', 'call')),
  body              text not null check (length(btrim(body)) >= 1 and length(body) <= 1000),
  payload           jsonb,
  reply_to_seq      bigint,
  deleted_at        timestamptz,
  created_at        timestamptz not null default now(),
  constraint direct_messages_client_unique unique (thread_id, sender_user_id, client_message_id),
  constraint direct_messages_thread_seq_unique unique (thread_id, seq)
);

alter table direct_messages enable row level security;
revoke all on table direct_messages from public, anon, authenticated;

comment on table direct_messages is
  'WR-55 (ADR 0317): رسائلُ المحادثةِ المباشرةِ بينَ الراكبِ وسائقِه (نصٌّ وموقعٌ وسطرُ مكالمة).';

create table if not exists direct_calls (
  id              uuid primary key default gen_random_uuid(),
  thread_id       uuid not null references direct_threads(id) on delete cascade,
  city_id         uuid not null references cities(id),
  caller_user_id  uuid references users(id) on delete set null,
  callee_user_id  uuid references users(id) on delete set null,
  caller_role     text not null check (caller_role in ('rider', 'driver')),
  state           text not null default 'ringing' check (state in ('ringing', 'active', 'ended')),
  outcome         text check (outcome in ('completed', 'missed', 'declined', 'failed')),
  created_at      timestamptz not null default now(),
  answered_at     timestamptz,
  ended_at        timestamptz,
  message_id      uuid references direct_messages(id) on delete set null,
  constraint direct_calls_ended_check check ((state = 'ended') = (outcome is not null and ended_at is not null)),
  constraint direct_calls_answered_check check (state <> 'active' or answered_at is not null)
);

alter table direct_calls enable row level security;
revoke all on table direct_calls from public, anon, authenticated;

comment on table direct_calls is
  'WR-55 (ADR 0317): مكالمةٌ صوتيّةٌ داخلَ المحادثةِ المباشرة — حالةٌ وتوقيتاتٌ بلا صوت.';

-- ── ٢) الثوابت ──────────────────────────────────────────────────────────────────
/** المحادثةُ «جارية» ما دامَ آخرُ ما كتبَه الراكبُ أحدثَ من هذه المدّة. */
create or replace function direct_chat_reply_window()
returns interval language sql immutable set search_path = public, pg_temp
as $$ select interval '30 minutes' $$;
revoke all on function direct_chat_reply_window() from public, anon, authenticated;

/** مدّةُ «السائقُ في الطريق». */
create or replace function direct_chat_on_the_way_window()
returns interval language sql immutable set search_path = public, pg_temp
as $$ select interval '2 hours' $$;
revoke all on function direct_chat_on_the_way_window() from public, anon, authenticated;

-- ── ٣) الطرفُ والحكم ─────────────────────────────────────────────────────────────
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

/** حالُ العلاقةِ بعينِ قارئِها — تُرفَقُ بكلِّ صفحةِ رسائلَ وبكلِّ عنصرِ قائمة. */
create or replace function direct_thread_state_json(p_thread_id uuid, p_viewer uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_thread direct_threads%rowtype;
  v_role text;
  v_available boolean;
  v_reason text;
  v_unread integer;
  v_last_seq bigint;
begin
  select * into v_thread from direct_threads t where t.id = p_thread_id;
  if not found then
    return null;
  end if;
  v_role := case when v_thread.rider_user_id = p_viewer then 'rider' else 'driver' end;
  select coalesce(da.is_available, false) into v_available
    from driver_availability da where da.driver_id = v_thread.driver_id;
  v_available := coalesce(v_available, false);
  if v_role = 'rider' then
    if not v_available and not v_thread.driver_accepts_offline then
      v_reason := 'driver_unavailable';
    end if;
  elsif v_thread.started_at is null then
    v_reason := 'wait_rider';
  elsif not (
    v_thread.rider_allows_driver_anytime
    or coalesce(v_thread.rider_last_message_at > now() - direct_chat_reply_window(), false)
    or coalesce(v_thread.on_the_way_until > now(), false)
  ) then
    v_reason := 'rider_restricted';
  end if;
  select coalesce(max(m.seq), 0) into v_last_seq from direct_messages m where m.thread_id = p_thread_id;
  select count(*) into v_unread from direct_messages m
   where m.thread_id = p_thread_id
     and m.sender_user_id <> p_viewer
     and m.deleted_at is null
     and m.seq > case when v_role = 'rider' then v_thread.rider_last_read_seq
                      else v_thread.driver_last_read_seq end;
  return jsonb_build_object(
    'thread_id', v_thread.id,
    'my_role', v_role,
    'writable', v_reason is null,
    'reason', v_reason,
    'favorite', v_thread.rider_favorite_at is not null,
    'started', v_thread.started_at is not null,
    'driver_available', v_available,
    'rider_allows_driver_anytime', v_thread.rider_allows_driver_anytime,
    'on_the_way_until', case when v_thread.on_the_way_until > now() then v_thread.on_the_way_until end,
    'driver_accepts_offline', v_thread.driver_accepts_offline,
    'driver_can_write_until', case
      when v_thread.started_at is null or v_thread.rider_allows_driver_anytime then null
      else nullif(greatest(
        coalesce(v_thread.rider_last_message_at + direct_chat_reply_window(), '-infinity'::timestamptz),
        coalesce(v_thread.on_the_way_until, '-infinity'::timestamptz)
      ), '-infinity'::timestamptz)
    end,
    'unread', v_unread,
    'last_seq', v_last_seq,
    'last_message_at', v_thread.last_message_at
  );
end;
$$;
revoke all on function direct_thread_state_json(uuid, uuid) from public, anon, authenticated;

-- ── ٤) عرضُ الرسالة ─────────────────────────────────────────────────────────────
create or replace function direct_message_view(p_message_id uuid, p_viewer uuid)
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
    'attachment', null,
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
  from direct_messages m
  left join direct_messages r on r.thread_id = m.thread_id and r.seq = m.reply_to_seq
  where m.id = p_message_id
$$;
revoke all on function direct_message_view(uuid, uuid) from public, anon, authenticated;

-- ── ٥) الإشعار ──────────────────────────────────────────────────────────────────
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

-- ── ٦) القراءةُ والكتابة (التواقيعُ والمردودُ كدوالِّ محادثةِ الطلب) ─────────────────
create or replace function list_direct_messages_page(
  p_telegram_id bigint,
  p_thread_id uuid,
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
  v_thread direct_threads%rowtype;
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_messages jsonb;
  v_min_seq bigint;
  v_has_older boolean := false;
  v_last_seq bigint;
  v_unread integer;
  v_my_read bigint;
  v_their_read bigint;
  v_their_active timestamptz;
  v_counterpart_name text;
  v_counterpart_language text;
  v_my_language text;
  v_deleted jsonb;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  select * into v_thread from direct_threads t where t.id = p_thread_id;

  with picked as (
    select * from (
      select m.id, m.seq from direct_messages m
       where m.thread_id = p_thread_id
         and p_before_seq is not null and m.seq < p_before_seq
       order by m.seq desc
       limit v_limit
    ) older
    union all
    select * from (
      select m.id, m.seq from direct_messages m
       where m.thread_id = p_thread_id
         and p_before_seq is null and p_after_seq is null
       order by m.seq desc
       limit v_limit
    ) tail
    union all
    select * from (
      select m.id, m.seq from direct_messages m
       where m.thread_id = p_thread_id
         and p_before_seq is null and p_after_seq is not null
         and m.seq > greatest(p_after_seq, 0)
       order by m.seq
       limit v_limit
    ) newer
  )
  select coalesce(jsonb_agg(direct_message_view(p.id, v_party.user_id) order by p.seq), '[]'::jsonb),
         min(p.seq)
    into v_messages, v_min_seq
    from picked p;

  if v_min_seq is not null then
    select exists (select 1 from direct_messages o where o.thread_id = p_thread_id and o.seq < v_min_seq)
      into v_has_older;
  end if;

  select coalesce(jsonb_agg(d.seq order by d.seq), '[]'::jsonb) into v_deleted
    from (
      select seq from direct_messages
       where thread_id = p_thread_id and deleted_at is not null
       order by seq desc
       limit 500
    ) d;

  select coalesce(max(seq), 0) into v_last_seq from direct_messages where thread_id = p_thread_id;
  if v_party.role = 'rider' then
    v_my_read := v_thread.rider_last_read_seq;
    v_their_read := v_thread.driver_last_read_seq;
    v_their_active := v_thread.driver_active_until;
  else
    v_my_read := v_thread.driver_last_read_seq;
    v_their_read := v_thread.rider_last_read_seq;
    v_their_active := v_thread.rider_active_until;
  end if;
  select count(*) into v_unread from direct_messages
   where thread_id = p_thread_id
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
      'id', p_thread_id,
      'service', 'transport',
      'status', 'direct',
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
    'delete_window_seconds', extract(epoch from order_chat_delete_window())::integer,
    'direct', direct_thread_state_json(p_thread_id, v_party.user_id)
  );
end;
$$;
revoke all on function list_direct_messages_page(bigint, uuid, bigint, bigint, integer)
  from public, anon, authenticated;
grant execute on function list_direct_messages_page(bigint, uuid, bigint, bigint, integer) to service_role;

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

create or replace function post_direct_message(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_client_message_id uuid,
  p_body text
) returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select post_direct_message_kind(p_telegram_id, p_thread_id, p_client_message_id, 'text', p_body, null)
$$;
revoke all on function post_direct_message(bigint, uuid, uuid, text) from public, anon, authenticated;
grant execute on function post_direct_message(bigint, uuid, uuid, text) to service_role;

create or replace function post_direct_message_reply(
  p_telegram_id bigint,
  p_thread_id uuid,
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
  v_viewer uuid;
begin
  v_result := post_direct_message_kind(p_telegram_id, p_thread_id, p_client_message_id, 'text', p_body, null);
  if coalesce((v_result ->> 'ok')::boolean, false) is not true
     or v_result ->> 'status' <> 'added'
     or p_reply_to_seq is null then
    return v_result;
  end if;
  v_id := (v_result -> 'message' ->> 'id')::uuid;
  update direct_messages m
     set reply_to_seq = p_reply_to_seq
   where m.id = v_id
     and exists (
       select 1 from direct_messages r
        where r.thread_id = p_thread_id and r.seq = p_reply_to_seq and r.seq < m.seq
     );
  select m.sender_user_id into v_viewer from direct_messages m where m.id = v_id;
  return jsonb_set(v_result, '{message}', direct_message_view(v_id, v_viewer));
end;
$$;
revoke all on function post_direct_message_reply(bigint, uuid, uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function post_direct_message_reply(bigint, uuid, uuid, text, bigint) to service_role;

create or replace function mark_direct_messages_read(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_seq bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_last bigint;
  v_seq bigint;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  select coalesce(max(seq), 0) into v_last from direct_messages where thread_id = p_thread_id;
  v_seq := least(greatest(coalesce(p_seq, 0), 0), v_last);
  update direct_threads t
     set rider_last_read_seq = case when v_party.role = 'rider'
           then greatest(t.rider_last_read_seq, v_seq) else t.rider_last_read_seq end,
         driver_last_read_seq = case when v_party.role = 'driver'
           then greatest(t.driver_last_read_seq, v_seq) else t.driver_last_read_seq end
   where t.id = p_thread_id;
  return jsonb_build_object('ok', true, 'status', 'read');
end;
$$;
revoke all on function mark_direct_messages_read(bigint, uuid, bigint) from public, anon, authenticated;
grant execute on function mark_direct_messages_read(bigint, uuid, bigint) to service_role;

create or replace function delete_direct_message(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_message_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_row direct_messages%rowtype;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  select * into v_row from direct_messages m
   where m.id = p_message_id and m.thread_id = p_thread_id
   for update;
  if v_row.id is null or v_row.sender_user_id <> v_party.user_id then
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_NOT_FOUND');
  end if;
  if v_row.deleted_at is not null then
    return jsonb_build_object('ok', true, 'status', 'duplicate', 'seq', v_row.seq,
      'message', direct_message_view(v_row.id, v_party.user_id));
  end if;
  if v_row.kind = 'call' or v_row.created_at < now() - order_chat_delete_window() then
    return jsonb_build_object('ok', false, 'error', 'MESSAGE_NOT_DELETABLE');
  end if;
  update direct_messages
     set deleted_at = now(), kind = 'text', body = '·', payload = null
   where id = v_row.id;
  update notification_outbox
     set status = 'canceled', updated_at = now()
   where kind = 'order_chat_message'
     and status = 'pending'
     and (payload ->> 'direct_thread_id') = p_thread_id::text
     and (payload ->> 'seq') = v_row.seq::text;
  return jsonb_build_object('ok', true, 'status', 'deleted', 'seq', v_row.seq,
    'message', direct_message_view(v_row.id, v_party.user_id));
end;
$$;
revoke all on function delete_direct_message(bigint, uuid, uuid) from public, anon, authenticated;
grant execute on function delete_direct_message(bigint, uuid, uuid) to service_role;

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
  update direct_threads t
     set rider_active_until = case when v_party.role = 'rider' then v_until else t.rider_active_until end,
         driver_active_until = case when v_party.role = 'driver' then v_until else t.driver_active_until end
   where t.id = p_thread_id;
  return jsonb_build_object('ok', true, 'active', p_active);
end;
$$;
revoke all on function touch_direct_chat_presence(bigint, uuid, boolean) from public, anon, authenticated;
grant execute on function touch_direct_chat_presence(bigint, uuid, boolean) to service_role;

-- ── ٧) المكالمة (كمكالمةِ الطلبِ حرفاً، على العلاقة) ─────────────────────────────
create or replace function direct_call_json(p_call_id uuid, p_viewer uuid)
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
  from direct_calls c where c.id = p_call_id
$$;
revoke all on function direct_call_json(uuid, uuid) from public, anon, authenticated;

create or replace function direct_call_finish(p_call_id uuid, p_outcome text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_call direct_calls%rowtype;
  v_seconds integer;
  v_body text;
  v_message direct_messages%rowtype;
begin
  select * into v_call from direct_calls where id = p_call_id for update;
  if v_call.id is null or v_call.state = 'ended' then
    return;
  end if;
  update direct_calls set state = 'ended', outcome = p_outcome, ended_at = now() where id = p_call_id;
  update notification_outbox
     set status = 'canceled', updated_at = now()
   where dedup_key = 'direct_call:' || p_call_id::text and status = 'pending';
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
  insert into direct_messages (
    thread_id, city_id, sender_user_id, sender_role, client_message_id, body, kind, payload
  ) values (
    v_call.thread_id, v_call.city_id, v_call.caller_user_id, v_call.caller_role, v_call.id, v_body, 'call', null
  )
  on conflict (thread_id, sender_user_id, client_message_id) do nothing
  returning * into v_message;
  if v_message.id is null then
    return;
  end if;
  update direct_calls set message_id = v_message.id where id = p_call_id;
  update direct_threads t
     set last_message_at = now(),
         started_at = case when v_call.caller_role = 'rider' then coalesce(t.started_at, now()) else t.started_at end,
         rider_last_message_at = case when v_call.caller_role = 'rider' then now() else t.rider_last_message_at end,
         rider_last_read_seq = case when v_call.caller_role = 'rider'
           then greatest(t.rider_last_read_seq, v_message.seq) else t.rider_last_read_seq end,
         driver_last_read_seq = case when v_call.caller_role = 'driver'
           then greatest(t.driver_last_read_seq, v_message.seq) else t.driver_last_read_seq end
   where t.id = v_call.thread_id;
  if p_outcome = 'missed' and v_call.callee_user_id is not null then
    perform enqueue_direct_chat_notice(v_call.thread_id, v_call.callee_user_id, v_call.caller_role, v_message.seq);
  end if;
end;
$$;
revoke all on function direct_call_finish(uuid, text) from public, anon, authenticated;

create or replace function direct_call_expire(p_thread_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_call direct_calls%rowtype;
begin
  for v_call in
    select * from direct_calls c
     where c.thread_id = p_thread_id
       and ((c.state = 'ringing'
             and c.created_at < now() - make_interval(secs => order_call_ring_seconds()))
         or (c.state = 'active' and c.answered_at < now() - interval '2 hours'))
  loop
    perform direct_call_finish(v_call.id, case when v_call.state = 'ringing' then 'missed' else 'completed' end);
  end loop;
end;
$$;
revoke all on function direct_call_expire(uuid) from public, anon, authenticated;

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

create or replace function end_direct_call(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_call_id uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_call direct_calls%rowtype;
  v_outcome text;
begin
  if p_reason is null or p_reason not in ('hangup', 'decline', 'cancel', 'timeout', 'failed') then
    return jsonb_build_object('ok', false, 'error', 'CALL_REASON_INVALID');
  end if;
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  select * into v_call from direct_calls c where c.id = p_call_id and c.thread_id = p_thread_id;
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
    perform direct_call_finish(v_call.id, v_outcome);
  end if;
  return jsonb_build_object('ok', true, 'status', 'ended', 'call', direct_call_json(v_call.id, v_party.user_id));
end;
$$;
revoke all on function end_direct_call(bigint, uuid, uuid, text) from public, anon, authenticated;
grant execute on function end_direct_call(bigint, uuid, uuid, text) to service_role;

create or replace function get_direct_call(p_telegram_id bigint, p_thread_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_live uuid;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  perform direct_call_expire(p_thread_id);
  select c.id into v_live from direct_calls c
   where c.thread_id = p_thread_id and c.state in ('ringing', 'active')
   order by c.created_at desc limit 1;
  return jsonb_build_object('ok', true, 'my_role', v_party.role,
    'call', case when v_live is null then null else direct_call_json(v_live, v_party.user_id) end);
end;
$$;
revoke all on function get_direct_call(bigint, uuid) from public, anon, authenticated;
grant execute on function get_direct_call(bigint, uuid) to service_role;

-- ── ٨) الإدارة: المفضّلةُ والعلاقةُ والإعدادات ───────────────────────────────────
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

/** يُحلُّ المستخدمُ الحيُّ من معرّفِ تيليجرام — `null` للممحوِّ وغيرِ الموجود. */
create or replace function direct_chat_actor(p_telegram_id bigint)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.id from users u where u.telegram_id = p_telegram_id and u.erased_at is null
$$;
revoke all on function direct_chat_actor(bigint) from public, anon, authenticated;

/** سائقُ طلبٍ للراكب: من الطلبِ لا من مدخلٍ حرّ — فلا يُفضَّلُ سائقٌ لم يجمعْه به طلب. */
create or replace function direct_order_driver(p_rider_user_id uuid, p_order_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select o.assigned_driver_id
    from orders o join riders r on r.id = o.rider_id
   where o.id = p_order_id
     and r.user_id = p_rider_user_id
     and o.assigned_driver_id is not null
     and o.status in ('matched', 'in_progress', 'completed')
$$;
revoke all on function direct_order_driver(uuid, uuid) from public, anon, authenticated;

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
  if v_role is null then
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
   where o.id = any(coalesce(p_order_ids[1:100], '{}'::uuid[]))
     and o.status in ('matched', 'in_progress', 'completed');
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;
revoke all on function list_rider_ride_drivers(bigint, uuid[]) from public, anon, authenticated;
grant execute on function list_rider_ride_drivers(bigint, uuid[]) to service_role;

-- ── ٩) التقاطُ الإشعار: فرعُ المحادثةِ المباشرة ──────────────────────────────────
-- منسوخةٌ حرفاً عن `20261104120000` (WR-42)، ولا يزيدُ فيها إلّا فرعُ `direct_thread_id`.
create or replace function claim_notification_delivery()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delivery notification_outbox%rowtype;
  v_token uuid := gen_random_uuid();
  v_max integer;
  v_payload jsonb;
  v_owner_telegram bigint;
  v_owner_language text;
  v_owner_kind text;
  v_resolution text;
  v_claim record;
  v_rider record;
  v_driver record;
  v_batch_limit integer;
  v_concurrency integer;
  v_claimed bigint;
  v_ride_kinds text[] := array[
    'offer', 'dispute_resolution',
    'negotiation_turn_opened', 'negotiation_turn_closed', 'negotiation_agreed',
    'wider_circle_opened', 'no_driver_found', 'order_cancelled',
    'lost_item_report',
    'safety_resolution_closed', 'safety_resolution_blocked',
    'rider_trip_notice', 'driver_candidate_notice', 'order_chat_message',
    'driver_location_reminder', 'driver_city_notice',
    'admin_order_intervention'
  ];
  v_chat_id text;
  v_undeliverable_reason text;
  v_party record;
begin
  update notification_outbox n
     set status = 'pending', claim_token = null, claimed_at = null, next_attempt_at = now()
   where n.status = 'sending'
     and n.kind = any(v_ride_kinds)
     and n.claimed_at is not null
     and n.claimed_at < now() - make_interval(secs => coalesce(
           (select greatest(1, (ps.value #>> '{}')::integer)
              from platform_settings ps
             where ps.city_id = n.city_id
               and ps.key = 'notification_claim_timeout_seconds'),
           300));

  select n.* into v_delivery from notification_outbox n
   where n.status = 'pending' and n.next_attempt_at <= now()
     and n.kind = any(v_ride_kinds)
     and not exists (
       select 1 from notification_outbox o
        where o.order_id = n.order_id
          -- `D8` (CAP-RUN-20261016-CONTINUATION): تسلسلُ «نفسِ الطلبِ» يَسري على
          -- المستلِمِ نفسِهِ فقط (المستلِمُ = recipient_user_id) — لا على الطلبِ كلِّهِ.
          -- القياسُ (جولةُ J1 على مقعدِ D8): عاصفةُ العروضِ للسائقينَ كانت تحجبُ
          -- إشعاراتِ الرحلةِ الحرجةَ للركابِ خلفَ أقدمِ عرضٍ لمُستلِمٍ آخرَ (بوابةُ
          -- رأسِ السطرِ داخلَ الطلبِ) — فتأخرتِ الحرجةُ خلفَ الدفعةِ المُغرقةِ.
          -- بالنطاقِ على المستلِمِ يبقى التسلسلُ المنطقيُّ لكلِّ مستلِمٍ (لا يرى
          -- أحدٌ قصتَهُ مبعثرةً) ويتحررُ المسارُ الحرجُ من حجبِ مستلِمٍ آخر.
          and o.recipient_user_id is not distinct from n.recipient_user_id
          and o.status = 'pending'
          and o.kind = any(v_ride_kinds)
          and o.next_attempt_at <= now()
          and (o.created_at, o.id) < (n.created_at, n.id)
          -- `LOAD-01` (P4): المحسومُ لا يحجبُ — صفٌّ ميّتٌ لا يؤجّلُ الحيَّ خلفَهُ.
          and not exists (
            select 1 from order_offers od
             where od.id = o.offer_id
               and od.status in ('accepted'::offer_status, 'cancelled'::offer_status, 'expired'::offer_status)
          )
     )
     -- `LOAD-01` (P4): العرضُ المحسومُ (قُبِلَ/أُلغيَ/انتهت صلاحيّتُه) ليس مرشّحًا
     -- للالتقاطِ أصلًا — كانَ يُلتقطُ ثمّ يُهجَرُ فورًا (دورةُ التقاطٍ كاملةٌ بلا أثرٍ).
     -- الصفُّ يظلُّ كما هو للكنسِ الدوريِّ (`sweep_decided_offer_notifications`) الذي
     -- يوسمُهُ بالسببِ نفسِهِ (`ABANDONED`) — فلا يُحذفُ حدثٌ ولا يتغيّرُ تدقيقٌ.
     and not exists (
       select 1 from order_offers decided
        where decided.id = n.offer_id
          and decided.status in ('accepted'::offer_status, 'cancelled'::offer_status, 'expired'::offer_status)
     )
   order by notification_kind_priority(n.kind), n.created_at
   for update skip locked limit 1;
  if not found then return jsonb_build_object('ok', true, 'delivery', null); end if;

  v_concurrency := queue_limit_or_null(v_delivery.city_id, 'outbox_queue_consumer_concurrency');
  select count(*) into v_claimed from notification_outbox n
   where n.city_id = v_delivery.city_id and n.status = 'sending';

  if v_concurrency is null or v_concurrency <= 0 or coalesce(v_claimed, 0) >= v_concurrency then
    perform record_queue_backpressure_event(
      v_delivery.city_id, 'notification_outbox', 'CONSUMER_CONCURRENCY',
      jsonb_build_object('claimed', v_claimed, 'consumer_concurrency', v_concurrency)
    );
    return jsonb_build_object(
      'ok', true, 'delivery', null, 'backpressure', 'CONSUMER_CONCURRENCY',
      'claimed', coalesce(v_claimed, 0), 'consumer_concurrency', v_concurrency
    );
  end if;

  select greatest(1, (value #>> '{}')::integer) into v_max from platform_settings
    where city_id = v_delivery.city_id and key = 'notification_delivery_max_attempts';
  if v_max is null then v_max := 3; end if;

  v_batch_limit := greatest(1, v_concurrency);

  update notification_outbox set status = 'sending', attempts = attempts + 1,
         claim_token = v_token, claimed_at = now()
   where id = v_delivery.id;

  if v_delivery.kind = 'offer' then
    -- `WR-08`: إثراءُ `PD-051` (`20260920210000`) مُعادٌ حرفًا — الخدمةُ والانطلاقُ والوصولُ
    -- والملاحظاتُ من `orders`. سقطَ في إعادةِ كتابةِ `20260921000000` وما بعدَها.
    select jsonb_build_object(
             'offer_id', o.id, 'order_id', o.order_id, 'driver_id', o.driver_id,
             'distance_km', o.distance_km::text, 'expires_at', o.expires_at,
             'offer_status', o.status::text,
             'service', ord.service::text,
             'pickup_label', ord.pickup_label,
             'dropoff_label', ord.dropoff_label,
             'notes', ord.notes
           )
      into v_payload
      from order_offers o
      join orders ord on ord.id = o.order_id
     where o.id = v_delivery.offer_id;
  elsif v_delivery.kind = 'dispute_resolution' then
    select u.telegram_id, u.language_code,
           case when tk.driver_id is not null then 'driver' else 'rider' end,
           tk.resolution
      into v_owner_telegram, v_owner_language, v_owner_kind, v_resolution
      from support_tickets tk
      left join drivers d on d.id = tk.driver_id
      left join riders r on r.id = tk.rider_id
      join users u on u.id = coalesce(d.user_id, r.user_id)
     where tk.id = (v_delivery.payload->>'ticket_id')::uuid;
    v_payload := v_delivery.payload || jsonb_build_object(
      'owner_telegram_id', v_owner_telegram::text,
      'owner_language', coalesce(v_owner_language, 'ar'),
      'owner_kind', v_owner_kind,
      'resolution', v_resolution
    );
  elsif v_delivery.kind in (
    'negotiation_turn_opened', 'negotiation_turn_closed', 'negotiation_agreed'
  ) then
    select c.negotiation_id, c.order_id, c.position,
           du.telegram_id::text as driver_chat_id, du.language_code as driver_language,
           ru.telegram_id::text as rider_chat_id, ru.language_code as rider_language,
           get_setting_number(c.city_id, 'unsubscribed_negotiate_seconds')::integer as seconds
      into v_claim
      from unsubscribed_claims c
      join drivers d on d.id = c.driver_id
      join users du on du.id = d.user_id
      join orders o on o.id = c.order_id
      join riders r on r.id = o.rider_id
      join users ru on ru.id = r.user_id
     where c.id = (v_delivery.payload->>'claim_id')::uuid;

    v_payload := v_delivery.payload || jsonb_build_object(
      'negotiation_id', v_claim.negotiation_id,
      'order_id', v_claim.order_id,
      'position', v_claim.position,
      'deadline_seconds', v_claim.seconds,
      'chat_id', case when v_delivery.payload->>'side' = 'driver'
                      then v_claim.driver_chat_id else v_claim.rider_chat_id end,
      'language', coalesce(
        case when v_delivery.payload->>'side' = 'driver'
             then v_claim.driver_language else v_claim.rider_language end,
        'ar'
      )
    );
  elsif v_delivery.kind in ('wider_circle_opened', 'no_driver_found', 'rider_trip_notice') then
    select ru.telegram_id::text as chat_id, ru.language_code as language,
           o.service::text     as service
      into v_rider
      from orders o
      join riders r on r.id = o.rider_id
      join users ru on ru.id = r.user_id
     where o.id = (v_delivery.payload->>'order_id')::uuid;

    v_payload := v_delivery.payload || jsonb_build_object(
      'chat_id', v_rider.chat_id,
      'language', coalesce(v_rider.language, 'ar'),
      'service', v_rider.service
    );
  elsif v_delivery.kind = 'order_cancelled' then
    select du.telegram_id::text as chat_id, du.language_code as language
      into v_driver
      from drivers d
      join users du on du.id = d.user_id
     where d.id = (v_delivery.payload->>'driver_id')::uuid;

    v_payload := v_delivery.payload || jsonb_build_object(
      'chat_id', v_driver.chat_id,
      'language', coalesce(v_driver.language, 'ar')
    );
  elsif v_delivery.kind in (
    'lost_item_report', 'driver_candidate_notice', 'driver_city_notice',
    'admin_order_intervention'
  ) then
    select du.telegram_id::text as chat_id, du.language_code as language
      into v_driver
      from drivers d
      join users du on du.id = d.user_id
     where d.id = (v_delivery.payload->>'driver_id')::uuid;

    v_payload := v_delivery.payload || jsonb_build_object(
      'chat_id', v_driver.chat_id,
      'language', coalesce(v_driver.language, 'ar')
    );
  elsif v_delivery.kind = 'driver_location_reminder' then
    -- `WR-12` — محادثةُ السائقِ ولغتُه، و**حالُه الآنَ** لا لحظةَ الإيداع: ما زالَ متوفّرًا
    -- وما زالَ موقعُه أقدمَ من مهلةِ التذكير؟ وإلّا يطويه المعالج.
    select du.telegram_id::text as chat_id, du.language_code as language,
           coalesce(da.is_available, false) as is_available,
           (coalesce(d.last_location_recorded_at, d.last_location_at) is null
             or coalesce(d.last_location_recorded_at, d.last_location_at)
                < now() - make_interval(secs => greatest(1, driver_location_reminder_seconds(d.city_id)))
           ) as still_stale,
           case when coalesce(d.last_location_recorded_at, d.last_location_at) is null then null
                else floor(extract(epoch from now() - coalesce(d.last_location_recorded_at, d.last_location_at)) / 60)::integer
           end as minutes
      into v_driver
      from drivers d
      join users du on du.id = d.user_id
      left join driver_availability da on da.driver_id = d.id
     where d.id = (v_delivery.payload->>'driver_id')::uuid;

    v_payload := v_delivery.payload || jsonb_build_object(
      'chat_id', v_driver.chat_id,
      'language', coalesce(v_driver.language, 'ar'),
      'is_available', coalesce(v_driver.is_available, false),
      'still_stale', coalesce(v_driver.still_stale, false),
      'minutes', v_driver.minutes
    );
  elsif v_delivery.kind in ('safety_resolution_closed', 'safety_resolution_blocked') then
    -- `PD-021` — إشعارُ مآلٍ عامٌّ للمُبلِّغِ. محادثتُهُ ولغتُهُ كما هما في
    -- القاعدةِ لحظةَ الالتقاطِ، والحمولةُ تَحملُ القرارَ لا السببَ الداخليَّ.
    select ru.telegram_id::text as chat_id, ru.language_code as language
      into v_rider
      from safety_incidents si
      join users ru on ru.id = si.reporter_user_id
     where si.id = (v_delivery.payload->>'incident_id')::uuid;

    v_payload := v_delivery.payload || jsonb_build_object(
      'chat_id', v_rider.chat_id,
      'language', coalesce(v_rider.language, 'ar')
    );
  elsif v_delivery.kind = 'order_chat_message' then
    -- `WR-04` — المستقبِلُ مُعلَنٌ في الصفّ (`recipient_user_id`)، ومحادثتُه ولغتُه حيّتان.
    -- و`read` = قرأَ الرسالةَ داخلَ Mini App قبلَ موعدِ التنبيه ⇒ المعالجُ يطويه.
    if v_delivery.payload ? 'direct_thread_id' then
      -- `WR-55` (ADR 0317) — المحادثةُ المباشرة: موضعُ القراءةِ في `direct_threads`، ولا حالَ طلبٍ.
      select u.telegram_id::text as chat_id, u.language_code as language,
             'direct'::text as order_status,
             (case when t.rider_user_id = u.id then t.rider_last_read_seq else t.driver_last_read_seq end)
               >= coalesce((v_delivery.payload->>'seq')::bigint, 0) as read
        into v_party
        from users u
        join direct_threads t on t.id = (v_delivery.payload->>'direct_thread_id')::uuid
       where u.id = v_delivery.recipient_user_id
         and u.erased_at is null;
    else
    select u.telegram_id::text as chat_id, u.language_code as language,
           o.status::text as order_status,
           coalesce(rd.last_read_seq, 0) >= coalesce((v_delivery.payload->>'seq')::bigint, 0) as read
      into v_party
      from users u
      join orders o on o.id = v_delivery.order_id
      left join order_message_reads rd on rd.order_id = o.id and rd.user_id = u.id
     where u.id = v_delivery.recipient_user_id
       and u.erased_at is null;
    end if;

    v_payload := v_delivery.payload || jsonb_build_object(
      'chat_id', v_party.chat_id,
      'language', coalesce(v_party.language, 'ar'),
      'order_status', v_party.order_status,
      'read', coalesce(v_party.read, false)
    );
  else
    v_payload := v_delivery.payload;
  end if;

  -- ---------------------------------------------------------------------------
  -- `SEC-19-ب-٣` — حرسُ العنوانِ الغائبِ
  --
  -- بعدَ حلِّ العنوانِ وقبلَ الإرجاعِ: إذا كانَ العنوانُ غائبًا، يُعلَنُ الصفُّ
  -- `undeliverable` بـ`died_at` وسببٍ مُسمّىً، ويُعادُ `delivery: null`.
  --
  -- والفرعُ `offer` لا يُفحَصُ ههنا — عنوانُهُ في TypeScript (الخطوةُ الرابعة).
  -- ---------------------------------------------------------------------------

  if v_delivery.kind = 'dispute_resolution' then
    v_chat_id := v_owner_telegram::text;
  elsif v_delivery.kind in (
    'negotiation_turn_opened', 'negotiation_turn_closed', 'negotiation_agreed'
  ) then
    v_chat_id := case when v_delivery.payload->>'side' = 'driver'
                      then v_claim.driver_chat_id else v_claim.rider_chat_id end;
  elsif v_delivery.kind in ('wider_circle_opened', 'no_driver_found', 'rider_trip_notice') then
    v_chat_id := v_rider.chat_id;
  elsif v_delivery.kind in (
    'order_cancelled', 'lost_item_report', 'driver_candidate_notice', 'driver_location_reminder',
    'driver_city_notice', 'admin_order_intervention'
  ) then
    v_chat_id := v_driver.chat_id;
  elsif v_delivery.kind in ('safety_resolution_closed', 'safety_resolution_blocked') then
    v_chat_id := v_rider.chat_id;
  elsif v_delivery.kind = 'order_chat_message' then
    v_chat_id := v_party.chat_id;
  else
    v_chat_id := null;
  end if;

  if v_chat_id is null and v_delivery.kind in (
    'dispute_resolution',
    'negotiation_turn_opened', 'negotiation_turn_closed', 'negotiation_agreed',
    'wider_circle_opened', 'no_driver_found',
    'order_cancelled', 'lost_item_report',
    'safety_resolution_closed', 'safety_resolution_blocked',
    'rider_trip_notice', 'driver_candidate_notice', 'order_chat_message',
    'driver_location_reminder', 'driver_city_notice',
    'admin_order_intervention'
  ) and (
    -- الحرسُ يقعُ فقطَ حينَ يَحملُ الحمولةُ المعرِّفَ المطلوبَ: فالكيانُ كانَ
    -- مُستهدَفاً لكنَّهُ تعذَّرَ الوصولُ إليه. أمّا الحمولةُ الفارغةُ فعيبُ بياناتٍ
    -- لا عجزَ تسليمٍ، فيُترَكُ للسلوكِ القائمِ (إرجاعٌ بـ`chat_id` غائبةٍ).
    (v_delivery.kind = 'dispute_resolution' and v_delivery.payload->>'ticket_id' is not null)
    or (v_delivery.kind in ('negotiation_turn_opened','negotiation_turn_closed','negotiation_agreed') and v_delivery.payload->>'claim_id' is not null)
    or (v_delivery.kind in ('wider_circle_opened','no_driver_found','rider_trip_notice') and v_delivery.payload->>'order_id' is not null)
    or (v_delivery.kind in ('order_cancelled','lost_item_report','driver_candidate_notice','driver_location_reminder','driver_city_notice','admin_order_intervention') and v_delivery.payload->>'driver_id' is not null)
    or (v_delivery.kind in ('safety_resolution_closed','safety_resolution_blocked') and v_delivery.payload->>'incident_id' is not null)
    or (v_delivery.kind = 'order_chat_message' and v_delivery.recipient_user_id is not null)
  ) then
    if v_delivery.kind in (
      'wider_circle_opened', 'no_driver_found',
      'dispute_resolution', 'lost_item_report', 'order_chat_message',
      'driver_location_reminder', 'driver_city_notice'
    ) then
      v_undeliverable_reason := 'TELEGRAM_DELIVERY_NOT_REQUIRED';
    else
      v_undeliverable_reason := 'TELEGRAM_DELIVERY_UNAVAILABLE';
    end if;

    update notification_outbox
       set status = 'undeliverable',
           died_at = now(),
           dead_reason = v_undeliverable_reason,
           claim_token = null,
           claimed_at = null
     where id = v_delivery.id;

    return jsonb_build_object(
      'ok', true, 'delivery', null,
      'undeliverable', v_delivery.id,
      'kind', v_delivery.kind,
      'reason', v_undeliverable_reason,
      'batch_limit', v_batch_limit
    );
  end if;

  return (
    select jsonb_build_object('ok', true, 'delivery', jsonb_build_object(
      'delivery_id', n.id, 'kind', n.kind, 'city_id', n.city_id,
      'claim_token', v_token, 'attempts', n.attempts, 'max_attempts', v_max,
      'batch_limit', v_batch_limit,
      'signal_wait_count', n.signal_wait_count,
      'payload', coalesce(v_payload, '{}'::jsonb)
    )) from notification_outbox n where n.id = v_delivery.id
  );
end $$;

revoke execute on function claim_notification_delivery() from public, anon, authenticated;
grant execute on function claim_notification_delivery() to service_role;
