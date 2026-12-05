-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-73 (ADR 0335) — وسائطُ المحادثةِ المباشرةِ بينَ الراكبِ والسائق: صورةٌ،
--   ورسالةٌ صوتيّة، ومقطعُ فيديو قصيرٌ (30 ثانيةً حدّاً أقصى). لا مستنداتٍ ولا ملفّات.
--   مستقلٌّ عن وسائطِ محادثةِ الطلب (`order_chat_attachments`): جدولٌ آخر، ومسارٌ آخر
--   (`direct/<thread>/<attachment>`)، ودلوٌ آخر (`direct-chat-media`)، ودوالُّ أخرى.
--   ١. جدولُ `direct_chat_attachments`: صفٌّ لكلِّ ملفٍّ، مربوطٌ بالغرفةِ والرافعِ ومعرّفِ
--      رسالةِ العميل، ثمّ بالرسالةِ نفسِها عندَ إنشائِها، ومعَه طرفا الغرفةِ (لمحوِ الحساب).
--   ٢. الاستبقاء: 30 يوماً من وقتِ الرفع (`ready_at`)، يُكتَبُ `expires_at` مرّةً واحدةً عندَ
--      الربطِ ولا يُمدَّدُ بفتحٍ ولا عرض (قيدٌ يُثبِتُه). بعدَها لا رابطَ، والملفُّ يُحذَفُ
--      فعليّاً، ويبقى موضعُ الرسالةِ «مرفقاً منتهيَ الصلاحية». هذا القرارُ للوسائطِ وحدَها؛
--      الرسائلُ النصّيّةُ وسجلّاتُ المكالماتِ تبقى `pendingDecision`.
--   ٣. نوعُ رسالةٍ `image`/`voice`/`video` في `direct_messages` (قيدٌ NOT VALID هنا، والتحقّقُ
--      في `20261210120100`).
--   ٤. دوالُّ للبوّابةِ والعاملِ وحدَهما (`service_role`): حجزٌ، وإسقاطٌ، وإرسالٌ بالوسيط،
--      وتفويضُ قراءة (يُعادُ عندَ كلِّ فتحٍ للرابط)، ومكنسةٌ بإعادةِ محاولةٍ متباعدة، ومحوُ
--      الحساب. كلُّها `security definer` بـ`search_path` ثابت، مقفلةٌ عن public/anon/authenticated.
-- الحالة: منفَّذ فعلياً — 2026-12-02.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/messaging/order-chat-store.ts` (`DIRECT_CHAT_MEDIA_FUNCTIONS`) ·
--   `apps/workers/src/jobs/sweep-direct-chat-media.ts`
--
-- ## الحكمُ (لا يتغيّرُ مَن يفتحُ المحادثة)
--   الطرفُ يُقرَأُ من `direct_chat_party` (WR-72): الحظرُ في أيِّ اتّجاهٍ، والحسابُ المحجوب،
--   والممحوّ ⇒ ليسَ طرفاً. الرفعُ يتطلّبُ `writable` كالنصّ، ويُعادُ الحكمُ بعدَ قفلِ الغرفةِ
--   في الحجزِ والربطِ معاً (حظرٌ التزمَ أثناءَ الانتظارِ يغلب). والقراءةُ ردٌّ واحدٌ
--   `ATTACHMENT_NOT_FOUND` لكلِّ رفض: لا يُميَّزُ الحظرُ عن الغيابِ ولا عن الانتهاء.
--
-- ## حذفُ الرسالة
--   `delete_direct_message` كما هي: الرسالةُ تصيرُ «محذوفة» فلا يُعرَضُ مرفقُها ولا يُفوَّضُ،
--   والمكنسةُ تلتقطُ ملفَّها (`message_gone`) فتحذفُه فعليّاً في شوطِها التالي.
--
-- ## التوافق
--   `direct_message_view` و`post_direct_message_kind` تُعادانِ بالتواقيعِ والمردودِ نفسِها؛
--   فرعا `text`/`location` حرفيّاً كما في `20261208120000`. بوّابةٌ أقدمُ (تراجعُ شيفرة) لا
--   تُرسِلُ وسيطاً، وتعرضُ الرسالةَ برمزِها (📷/🎤/🎬).
--
-- ## التراجع (آمن)
--   1) شيفرةً: `DIRECT_CHAT_MEDIA` غيرُ `enabled` ⇒ لا رفعَ جديد، والقراءةُ تبقى حتّى الانتهاء.
--   2) مخطَّطاً، بعدَ حذفِ كائناتِ الدلوِ `direct-chat-media`:
--        update direct_messages set kind = 'text', payload = null where kind in ('image','voice','video');
--        -- ثمَّ إعادةُ `direct_message_view` من `20261120150000` و`post_direct_message_kind` من
--        -- `20261208120000` وقيدِ النوعِ القديم (text/location/call)، وإسقاطُ دوالِّ هذا الملفِّ
--        -- وجدولِ `direct_chat_attachments`. الرسائلُ تبقى نصّاً رمزيّاً مقروءاً.
-- ============================================================================

create table if not exists direct_chat_attachments (
  id                 uuid primary key default gen_random_uuid(),
  -- `set null` لا `cascade`: زوالُ الغرفةِ (محوُ حساب) أو الرسالةِ لا يُسقِطُ سجلَّ الملفِّ قبلَ
  -- أن يُحذَفَ الملفُّ نفسُه من المخزن — المكنسةُ تلتقطُه بحكمِ `message_gone`.
  thread_id          uuid references direct_threads(id) on delete set null,
  city_id            uuid not null references cities(id),
  uploader_user_id   uuid references users(id) on delete set null,
  -- طرفا الغرفةِ وقتَ الرفع: يبقيانِ بعدَ زوالِ الغرفةِ ليقيّدا محوَ الحسابِ بصاحبِه.
  rider_user_id      uuid references users(id) on delete set null,
  driver_user_id     uuid references users(id) on delete set null,
  client_message_id  uuid not null,
  kind               text not null,
  mime_type          text not null,
  byte_size          integer not null,
  width              integer,
  height             integer,
  duration_ms        integer,
  object_path        text not null,
  status             text not null default 'pending',
  message_id         uuid references direct_messages(id) on delete set null,
  created_at         timestamptz not null default now(),
  ready_at           timestamptz,
  expires_at         timestamptz,
  deleted_at         timestamptz,
  purge_attempts     integer not null default 0,
  next_purge_at      timestamptz,
  last_purge_error   text,
  constraint direct_chat_attachments_kind_check check (kind in ('image', 'voice', 'video')),
  constraint direct_chat_attachments_mime_check check (
    (kind = 'image' and mime_type in ('image/jpeg', 'image/png', 'image/webp'))
    or (kind = 'voice' and mime_type in ('audio/webm', 'audio/mp4', 'audio/ogg'))
    or (kind = 'video' and mime_type in ('video/mp4', 'video/webm', 'video/quicktime'))
  ),
  -- الصورةُ والصوتُ 5 MiB، والفيديو 20 MiB (ثلاثونَ ثانية) — الحدُّ نفسُه في البوّابةِ والدلو.
  constraint direct_chat_attachments_size_check check (
    byte_size >= 1
    and byte_size <= case when kind = 'video' then 20971520 else 5242880 end
  ),
  constraint direct_chat_attachments_image_dims_check check (
    kind <> 'image' or (width between 1 and 10000 and height between 1 and 10000)
  ),
  constraint direct_chat_attachments_voice_duration_check check (
    kind <> 'voice' or duration_ms between 300 and 120000
  ),
  constraint direct_chat_attachments_video_duration_check check (
    kind <> 'video' or duration_ms between 300 and 30000
  ),
  constraint direct_chat_attachments_status_check check (status in ('pending', 'ready', 'deleted')),
  constraint direct_chat_attachments_ready_check check (
    status = 'pending' or (ready_at is not null and expires_at is not null)
  ),
  -- 30 يوماً من الرفعِ بالضبط: لا يُمدَّدُ الموعدُ بفتحٍ أو عرضٍ ولا بكتابةٍ لاحقة.
  constraint direct_chat_attachments_expiry_check check (
    expires_at is null or expires_at = ready_at + interval '30 days'
  ),
  constraint direct_chat_attachments_purge_attempts_check check (purge_attempts >= 0),
  constraint direct_chat_attachments_purge_error_check check (
    last_purge_error is null or last_purge_error ~ '^[A-Z_]{1,40}$'
  ),
  constraint direct_chat_attachments_path_check check (
    object_path ~ '^direct/[0-9a-f-]{36}/[0-9a-f-]{36}$'
    and split_part(object_path, '/', 3) = id::text
  ),
  constraint direct_chat_attachments_path_key unique (object_path),
  constraint direct_chat_attachments_message_key unique (message_id),
  constraint direct_chat_attachments_client_key unique (thread_id, uploader_user_id, client_message_id)
);

-- فهارسُ المكنسةِ والحصّةِ والمحو في `20261210120200` بـ`concurrently`.

alter table direct_chat_attachments enable row level security;
revoke all on table direct_chat_attachments from public, anon, authenticated;

comment on table direct_chat_attachments is
  'WR-73 (ADR 0335): ملفّاتُ المحادثةِ المباشرة (صورة/صوت/فيديو ≤30ث) في الدلوِ الخاصِّ direct-chat-media. لا روابطَ عامّة؛ تُقرأُ برابطٍ موقَّعٍ قصيرٍ تُعيدُ البوّابةُ تفويضَه عندَ كلِّ فتح. تُحذَفُ بعدَ 30 يوماً من الرفعِ (expires_at ثابت).';

-- ── قيودُ الرسالة (NOT VALID هنا، والتحقّقُ في الهجرةِ التالية) ─────────────────
do $$
begin
  alter table direct_messages drop constraint if exists direct_messages_kind_check;
  alter table direct_messages add constraint direct_messages_kind_check
    check (kind in ('text', 'location', 'call', 'image', 'voice', 'video')) not valid;

  alter table direct_messages drop constraint if exists direct_messages_media_payload_check;
  alter table direct_messages add constraint direct_messages_media_payload_check
    check (
      kind not in ('image', 'voice', 'video')
      or (payload is not null and jsonb_typeof(payload -> 'attachment_id') = 'string')
    ) not valid;
end;
$$;

-- ── الحدود ────────────────────────────────────────────────────────────────────
/** حصّةُ المُرسِلِ في الغرفةِ الواحدة: 30 ملفّاً في كلِّ 24 ساعة (تُطابقُ `DIRECT_CHAT_MEDIA_LIMITS`). */
create or replace function direct_chat_media_quota()
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$ select 30 $$;
revoke all on function direct_chat_media_quota() from public, anon, authenticated;

-- ── العرض: مرفقُ الرسالةِ ومتاحيّتُه ─────────────────────────────────────────────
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
    -- WR-73: المرفقُ يُعرَضُ بوصفِه؛ و`available` كاذبةٌ بعدَ الانتهاءِ (ولو قبلَ مرورِ المكنسة)
    -- فيبقى موضعُ الرسالةِ «منتهيَ الصلاحية» بلا رابط.
    'attachment', case when a.id is null or m.deleted_at is not null then null else jsonb_build_object(
      'id', a.id, 'kind', a.kind, 'mime_type', a.mime_type, 'byte_size', a.byte_size,
      'width', a.width, 'height', a.height, 'duration_ms', a.duration_ms,
      'available', a.status = 'ready' and a.expires_at > now(),
      'expires_at', a.expires_at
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
  from direct_messages m
  left join direct_chat_attachments a on a.message_id = m.id
  left join direct_messages r on r.thread_id = m.thread_id and r.seq = m.reply_to_seq
  where m.id = p_message_id
$$;
revoke all on function direct_message_view(uuid, uuid) from public, anon, authenticated;

-- ── الحجز ─────────────────────────────────────────────────────────────────────
create or replace function reserve_direct_chat_attachment(
  p_telegram_id bigint,
  p_thread_id uuid,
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
  v_thread direct_threads%rowtype;
  v_existing direct_chat_attachments%rowtype;
  v_message direct_messages%rowtype;
  v_id uuid;
  v_count integer;
begin
  if p_client_message_id is null then
    return jsonb_build_object('ok', false, 'error', 'CLIENT_ID_INVALID');
  end if;
  if p_kind is null or p_kind not in ('image', 'voice', 'video')
     or p_byte_size is null or p_byte_size < 1
     or p_byte_size > (case when p_kind = 'video' then 20971520 else 5242880 end)
     or (p_kind = 'image' and (p_mime_type is null
           or p_mime_type not in ('image/jpeg', 'image/png', 'image/webp')
           or p_width is null or p_height is null
           or p_width not between 1 and 10000 or p_height not between 1 and 10000))
     or (p_kind = 'voice' and (p_mime_type is null
           or p_mime_type not in ('audio/webm', 'audio/mp4', 'audio/ogg')
           or p_duration_ms is null or p_duration_ms not between 300 and 120000))
     or (p_kind = 'video' and (p_mime_type is null
           or p_mime_type not in ('video/mp4', 'video/webm', 'video/quicktime')
           or p_duration_ms is null or p_duration_ms not between 300 and 30000)) then
    return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
  end if;

  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('direct_chat:' || p_thread_id::text, 0));
  -- الحكمُ يُعادُ بعدَ القفل: حظرٌ التزمَ أثناءَ الانتظارِ يغلبُ الرفع.
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'CHAT_NOT_FOUND');
  end if;

  select * into v_message from direct_messages m
   where m.thread_id = p_thread_id
     and m.sender_user_id = v_party.user_id
     and m.client_message_id = p_client_message_id;
  if found then
    return jsonb_build_object(
      'ok', true, 'status', 'duplicate', 'message', direct_message_view(v_message.id, v_party.user_id)
    );
  end if;

  if not v_party.writable then
    return jsonb_build_object('ok', false, 'error', 'CHAT_CLOSED', 'reason', v_party.reason);
  end if;

  select * into v_existing from direct_chat_attachments a
   where a.thread_id = p_thread_id
     and a.uploader_user_id = v_party.user_id
     and a.client_message_id = p_client_message_id
   for update;
  if found then
    if v_existing.status <> 'pending' or v_existing.kind <> p_kind then
      return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
    end if;
    update direct_chat_attachments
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

  select count(*) into v_count from direct_chat_attachments a
   where a.thread_id = p_thread_id
     and a.uploader_user_id = v_party.user_id
     and a.created_at > now() - interval '24 hours';
  if v_count >= direct_chat_media_quota() then
    return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_QUOTA');
  end if;

  select * into v_thread from direct_threads t where t.id = p_thread_id;
  v_id := gen_random_uuid();
  insert into direct_chat_attachments (
    id, thread_id, city_id, uploader_user_id, rider_user_id, driver_user_id, client_message_id,
    kind, mime_type, byte_size, width, height, duration_ms, object_path
  ) values (
    v_id, p_thread_id, v_party.city_id, v_party.user_id, v_thread.rider_user_id,
    v_thread.driver_user_id, p_client_message_id, p_kind, p_mime_type, p_byte_size,
    case when p_kind = 'image' then p_width end,
    case when p_kind = 'image' then p_height end,
    case when p_kind in ('voice', 'video') then p_duration_ms end,
    'direct/' || p_thread_id::text || '/' || v_id::text
  );

  return jsonb_build_object(
    'ok', true, 'status', 'reserved',
    'attachment_id', v_id, 'object_path', 'direct/' || p_thread_id::text || '/' || v_id::text
  );
end;
$$;
revoke all on function reserve_direct_chat_attachment(bigint, uuid, uuid, text, text, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function reserve_direct_chat_attachment(bigint, uuid, uuid, text, text, integer, integer, integer, integer)
  to service_role;

/** إسقاطُ حجزٍ معلَّقٍ بعدَ فشلِ الرفعِ أو الربط — يُعيدُ مسارَه ليُحذَفَ من المخزن. */
create or replace function discard_direct_chat_attachment(p_attachment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_path text;
begin
  delete from direct_chat_attachments
   where id = p_attachment_id and status = 'pending'
  returning object_path into v_path;
  return jsonb_build_object('ok', true, 'object_path', v_path);
end;
$$;
revoke all on function discard_direct_chat_attachment(uuid) from public, anon, authenticated;
grant execute on function discard_direct_chat_attachment(uuid) to service_role;

-- ── الإرسال: فرعُ الوسيطِ في `post_direct_message_kind` ───────────────────────────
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
  v_attachment_id uuid;
  v_attachment direct_chat_attachments%rowtype;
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
    -- WR-73: لا يُقبَلُ إلّا بمرفقٍ محجوزٍ للمُرسِلِ نفسِه في الغرفةِ نفسِها بالمعرّفِ نفسِه.
    if p_payload is null
       or jsonb_typeof(p_payload -> 'attachment_id') is distinct from 'string'
       or (p_payload ->> 'attachment_id') !~ '^[0-9a-fA-F-]{36}$' then
      return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_INVALID');
    end if;
    v_attachment_id := (p_payload ->> 'attachment_id')::uuid;
    v_body := case v_kind when 'image' then '📷' when 'video' then '🎬' else '🎤' end;
  else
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

  if v_attachment_id is not null then
    select * into v_attachment from direct_chat_attachments a
     where a.id = v_attachment_id
       and a.thread_id = p_thread_id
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
  elsif v_attachment.id is not null then
    -- موعدُ الانتهاءِ يُكتَبُ هنا مرّةً واحدة: 30 يوماً من الرفع، لا يتغيّرُ بعدَها.
    update direct_chat_attachments
       set status = 'ready', message_id = v_row.id, ready_at = now(),
           expires_at = now() + interval '30 days'
     where id = v_attachment.id;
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

-- ── تفويضُ القراءة: عندَ إصدارِ الرابطِ وعندَ كلِّ فتحٍ له ───────────────────────
/**
 * ردٌّ واحدٌ لكلِّ رفض (`ATTACHMENT_NOT_FOUND`): غيرُ الطرف، والمحظور، والغرفةُ الأخرى،
 * والمحذوفةُ رسالتُه، والمنتهي، والمعلَّق — لا يُميَّزُ أحدُها عن الآخر.
 */
create or replace function authorize_direct_chat_attachment_read(
  p_telegram_id bigint,
  p_thread_id uuid,
  p_attachment_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_party record;
  v_attachment direct_chat_attachments%rowtype;
begin
  select * into v_party from direct_chat_party(p_telegram_id, p_thread_id);
  if v_party is null or v_party.user_id is null then
    return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_NOT_FOUND');
  end if;
  select a.* into v_attachment
    from direct_chat_attachments a
    join direct_messages m on m.id = a.message_id
   where a.id = p_attachment_id
     and a.thread_id = p_thread_id
     and m.thread_id = p_thread_id
     and m.deleted_at is null
     and a.status = 'ready'
     and a.expires_at > now();
  if v_attachment.id is null then
    return jsonb_build_object('ok', false, 'error', 'ATTACHMENT_NOT_FOUND');
  end if;
  return jsonb_build_object(
    'ok', true,
    'object_path', v_attachment.object_path,
    'mime_type', v_attachment.mime_type,
    'byte_size', v_attachment.byte_size,
    'expires_at', v_attachment.expires_at
  );
end;
$$;
revoke all on function authorize_direct_chat_attachment_read(bigint, uuid, uuid)
  from public, anon, authenticated;
grant execute on function authorize_direct_chat_attachment_read(bigint, uuid, uuid) to service_role;

-- ── المكنسة ───────────────────────────────────────────────────────────────────
/**
 * ما يجبُ حذفُ ملفِّه الآن:
 *   - `orphan_pending`: حجزٌ معلَّقٌ أقدمُ من 15 دقيقة (رفعٌ أو ربطٌ فشل).
 *   - `message_gone`: ملفٌّ زالت غرفتُه أو رسالتُه أو حُذفت رسالتُه.
 *   - `retention`: بلغَ موعدَه (30 يوماً من الرفع).
 * وما فشلَ حذفُه يُؤجَّلُ إلى `next_purge_at` (تباعدٌ أُسّيٌّ حتّى 6 ساعات) ثمّ يُعادُ.
 */
create or replace function claim_direct_chat_media_sweep(p_limit integer default 100)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'object_path', c.object_path, 'reason', c.reason
         ) order by c.created_at), '[]'::jsonb)
    from (
      select a.id, a.object_path, a.created_at,
             case
               when a.status = 'pending' then 'orphan_pending'
               when a.message_id is null or a.thread_id is null or m.deleted_at is not null
                 then 'message_gone'
               else 'retention'
             end as reason
        from direct_chat_attachments a
        left join direct_messages m on m.id = a.message_id
       where (a.next_purge_at is null or a.next_purge_at <= now())
         and (
           (a.status = 'pending' and a.created_at < now() - interval '15 minutes')
           or (a.status = 'ready' and (a.message_id is null or a.thread_id is null))
           or (a.status = 'ready' and m.deleted_at is not null)
           or (a.status = 'ready' and a.expires_at <= now())
         )
       order by a.created_at
       limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) c;
$$;
revoke all on function claim_direct_chat_media_sweep(integer) from public, anon, authenticated;
grant execute on function claim_direct_chat_media_sweep(integer) to service_role;

/**
 * بعدَ حذفِ الملفِّ من المخزن: المعلَّقُ يُحذَفُ صفُّه، والجاهزُ يصيرُ `deleted` ويبقى أثرُه
 * (الرسالةُ تقولُ «انتهت صلاحيةُ المرفق» ولا تختفي من السجلّ).
 */
create or replace function complete_direct_chat_media_sweep(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_removed integer;
  v_expired integer;
begin
  delete from direct_chat_attachments where id = any(p_ids) and status = 'pending';
  get diagnostics v_removed = row_count;
  update direct_chat_attachments
     set status = 'deleted', deleted_at = now(), next_purge_at = null, last_purge_error = null
   where id = any(p_ids) and status = 'ready';
  get diagnostics v_expired = row_count;
  return jsonb_build_object('ok', true, 'removed', v_removed, 'expired', v_expired);
end;
$$;
revoke all on function complete_direct_chat_media_sweep(uuid[]) from public, anon, authenticated;
grant execute on function complete_direct_chat_media_sweep(uuid[]) to service_role;

/** فشلُ حذفِ ملفٍّ: يُعدُّ ويُؤجَّلُ ثمَّ يُعاد — لا يُعلَّمُ «محذوفاً» وهو في المخزن. */
create or replace function fail_direct_chat_media_sweep(p_ids uuid[], p_error text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_error text := case when p_error ~ '^[A-Z_]{1,40}$' then p_error else 'STORE_FAILED' end;
begin
  update direct_chat_attachments
     set purge_attempts = purge_attempts + 1,
         last_purge_error = v_error,
         next_purge_at = now() + least(
           interval '6 hours',
           interval '1 minute' * power(2, least(purge_attempts, 12))
         )
   where id = any(p_ids) and status in ('pending', 'ready');
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'deferred', v_count);
end;
$$;
revoke all on function fail_direct_chat_media_sweep(uuid[], text) from public, anon, authenticated;
grant execute on function fail_direct_chat_media_sweep(uuid[], text) to service_role;

-- ── محوُ الحساب (WR-39 · ADR 0306): فوراً بعدَ إتمامِ المحو ───────────────────────
/**
 * ملفّاتُ صاحبِ الحسابِ الممحوّ، وملفّاتُ الطرفِ الآخرِ في غرفةٍ زالت بمحوِه. العزلُ شرطٌ هنا:
 * لا يُلتقَطُ ملفٌّ لا يكونُ صاحبُ الحسابِ رافعَه أو طرفاً في غرفتِه الزائلة.
 */
create or replace function claim_direct_chat_media_purge(p_user_id uuid, p_limit integer default 500)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'object_path', c.object_path)), '[]'::jsonb)
    from (
      select a.id, a.object_path
        from direct_chat_attachments a
       where p_user_id is not null
         and a.status in ('pending', 'ready')
         and (
           a.uploader_user_id = p_user_id
           or (a.thread_id is null and (a.rider_user_id = p_user_id or a.driver_user_id = p_user_id))
         )
       order by a.created_at
       limit least(greatest(coalesce(p_limit, 500), 1), 500)
    ) c;
$$;
revoke all on function claim_direct_chat_media_purge(uuid, integer) from public, anon, authenticated;
grant execute on function claim_direct_chat_media_purge(uuid, integer) to service_role;

create or replace function complete_direct_chat_media_purge(p_ids uuid[], p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_removed integer;
  v_purged integer;
begin
  delete from direct_chat_attachments a
   where a.id = any(p_ids) and a.status = 'pending'
     and (a.uploader_user_id = p_user_id
          or (a.thread_id is null and (a.rider_user_id = p_user_id or a.driver_user_id = p_user_id)));
  get diagnostics v_removed = row_count;
  update direct_chat_attachments a
     set status = 'deleted', deleted_at = now(), next_purge_at = null, last_purge_error = null
   where a.id = any(p_ids) and a.status = 'ready'
     and (a.uploader_user_id = p_user_id
          or (a.thread_id is null and (a.rider_user_id = p_user_id or a.driver_user_id = p_user_id)));
  get diagnostics v_purged = row_count;
  return jsonb_build_object('ok', true, 'removed', v_removed, 'purged', v_purged);
end;
$$;
revoke all on function complete_direct_chat_media_purge(uuid[], uuid) from public, anon, authenticated;
grant execute on function complete_direct_chat_media_purge(uuid[], uuid) to service_role;
