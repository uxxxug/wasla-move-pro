-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-64 (ADR 0326) — العلاقاتُ الستّ والدوائرُ والتزكياتُ الاختياريّة (المرحلة 1A، PR 3).
--   خمسةُ جداولَ جديدةٍ بتصنيفِ `CORE` ووجهةِ `MOVE_TO_CORE`، ودوالُّ `security definer` يناديها
--   دورُ الخدمةِ (البوّابة) وحدَه:
--     - `network_relationships`  — ما يقرّرُه صاحبُه وحدَه تجاهَ شخص: حفظٌ أو تقييدٌ أو حظر.
--     - `circles`                — دوائرُ خاصّةٌ (`personal_group` وحدَه في 1A) يملكُها شخص.
--     - `circle_members`         — دعوةٌ (`invited`) بملاحظةٍ ومهلةٍ ثمَّ عضويّةٌ (`active`) بقبولِ المدعوّ.
--     - `circle_consent_log`     — سجلٌّ إلحاقيٌّ لكلِّ موافقةٍ وسحبٍ (دوائرُ وعلاقاتٌ وتزكيات).
--     - `network_endorsements`   — تزكيةٌ بموافقتينِ منفصلتينِ قابلتينِ للسحب.
--
-- ## المستوياتُ الستّ (`network_relationship_level`)
--   تُحسَبُ في الخادمِ بأولويّةٍ ثابتة: `BLOCKED` ← `RESTRICTED` ← `ACTIVE_ENGAGEMENT` (طلبٌ
--   جارٍ بينَهما، من `orders`) ← `CIRCLE_MEMBER` (عضويّةٌ نشطةٌ مشتركة) ← `VERIFIED_COUNTERPART`
--   (رحلةٌ مكتملةٌ واحدةٌ على الأقلّ، من `orders`) ← `REQUEST_PENDING` (دعوةٌ قائمة) ←
--   `SAVED_CONTACT` ← `NONE`. المستويانِ المشتقّانِ لا يُكتَبانِ ولا يُقبَلانِ مدخلًا.
--
-- ## No Block Oracle
--   كلُّ أمرٍ على شخصٍ يمرُّ بـ`network_visible_target`: رمزٌ مجهولٌ أو حسابٌ محجوبٌ أو ممحوٌّ
--   أو طاقمٌ أو **شخصٌ حظرَ السائلَ** — كلُّها «غيرُ موجود» بالجوابِ نفسِه. والتقييدُ لا يُكشَف:
--   دعوةُ من قيّدَك تُكتَبُ مخفيّةً عنه (`hidden_from_member`) وتنقضي بمهلتِها كأيِّ دعوة.
--
-- ## الحدود (أمرُ المالك 2026-11-30)
--   20 دائرةً لكلِّ مالك، و50 عضوًا (نشطًا أو مدعوًّا) لكلِّ دائرة، و20 دعوةً في اليومِ لكلِّ
--   داعٍ — حصّةٌ في القاعدةِ لا حدُّ معدّل (نافذةُ حدِّ المعدّلِ لا تتجاوزُ 3600 ثانية).
--
-- الفهارسُ في هجراتٍ مستقلّةٍ بطورِ `index` بلا معاملة (CAP-007): `20261201120100…120600`.
-- الحالة: منفَّذ فعلياً — 2026-12-01.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/network/network-adapters.ts` عبرَ `/v1/network/*`.
--
-- ## التوافق
--   جداولُ ودوالُّ جديدةٌ وحدَها. مفضّلو `WR-55` (`direct_threads`) لا يُمَسّون ولا يُرحَّلون.
--   الإصدارُ السابقُ من البوّابةِ لا يقرأُ شيئًا من هذا.
--
-- ## التراجع (آمن قبلَ أيِّ كتابةٍ حقيقيّة)
--   `drop function` للدوالِّ الستّ، ثمَّ `drop table network_endorsements, circle_consent_log,
--   circle_members, circles, network_relationships;` — بعدَ إعادةِ البوّابةِ السابقة وإعادةِ
--   `erase_my_account`/`export_my_data` من `20261129120200`.
-- ============================================================================

create table if not exists network_relationships (
  owner_user_id        uuid not null references users(id) on delete cascade,
  counterpart_user_id  uuid not null references users(id) on delete cascade,
  city_id              uuid not null references cities(id),
  state                text not null check (state in ('saved', 'restricted', 'blocked')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  primary key (owner_user_id, counterpart_user_id),
  constraint network_relationships_distinct check (owner_user_id <> counterpart_user_id)
);
alter table network_relationships enable row level security;
revoke all on table network_relationships from public, anon, authenticated;
comment on table network_relationships is
  'WR-64 (ADR 0326): قرارُ صاحبِ الصفِّ تجاهَ شخص — حفظٌ أو تقييدٌ أو حظر. CORE / MOVE_TO_CORE.';

create table if not exists circles (
  id             uuid primary key default gen_random_uuid(),
  owner_user_id  uuid not null references users(id) on delete cascade,
  city_id        uuid not null references cities(id),
  circle_type    text not null default 'personal_group' check (circle_type = 'personal_group'),
  name           text not null check (length(btrim(name)) between 1 and 40),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table circles enable row level security;
revoke all on table circles from public, anon, authenticated;
comment on table circles is
  'WR-64 (ADR 0326): دائرةٌ خاصّةٌ يملكُها شخص (personal_group في 1A). CORE / MOVE_TO_CORE.';

create table if not exists circle_members (
  circle_id            uuid not null references circles(id) on delete cascade,
  member_user_id       uuid not null references users(id) on delete cascade,
  city_id              uuid not null references cities(id),
  status               text not null check (status in ('invited', 'active')),
  invited_by_user_id   uuid references users(id) on delete set null,
  note                 text check (note is null or length(note) <= 140),
  hidden_from_member   boolean not null default false,
  invited_at           timestamptz not null default now(),
  expires_at           timestamptz,
  joined_at            timestamptz,
  notification_policy  text not null default 'all' check (notification_policy in ('all', 'important', 'none')),
  primary key (circle_id, member_user_id),
  constraint circle_members_invite_shape check (
    (status = 'invited' and expires_at is not null and joined_at is null)
    or (status = 'active' and joined_at is not null)
  )
);
alter table circle_members enable row level security;
revoke all on table circle_members from public, anon, authenticated;
comment on table circle_members is
  'WR-64 (ADR 0326): دعوةٌ إلى دائرةٍ ثمَّ عضويّةٌ بقبولِ المدعوّ. CORE / MOVE_TO_CORE.';

create table if not exists circle_consent_log (
  id               bigint generated always as identity primary key,
  city_id          uuid not null references cities(id),
  circle_id        uuid references circles(id) on delete set null,
  actor_user_id    uuid references users(id) on delete set null,
  subject_user_id  uuid references users(id) on delete set null,
  action           text not null check (action in (
    'circle.create', 'circle.delete', 'circle.invite', 'circle.invite_accept',
    'circle.invite_decline', 'circle.leave', 'circle.member_remove', 'circle.notification_policy',
    'relationship.saved', 'relationship.restricted', 'relationship.blocked', 'relationship.cleared',
    'endorsement.give', 'endorsement.revoke', 'endorsement.display', 'endorsement.hide'
  )),
  created_at       timestamptz not null default now()
);
alter table circle_consent_log enable row level security;
revoke all on table circle_consent_log from public, anon, authenticated;
comment on table circle_consent_log is
  'WR-64 (ADR 0326): سجلٌّ إلحاقيٌّ للموافقاتِ وسحبِها. لا حذفَ، والتعديلُ الوحيدُ تجهيلُ المعرّفات.';

/** إلحاقيٌّ: الحذفُ مرفوض، والتحديثُ لا يقبلُ إلّا إفراغَ معرّفٍ (تجهيلُ المحوِ وأثرُ `set null`). */
create or replace function circle_consent_log_append_only()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'CIRCLE_CONSENT_LOG_APPEND_ONLY' using errcode = '55000';
  end if;
  if new.id <> old.id or new.city_id <> old.city_id or new.action <> old.action
     or new.created_at <> old.created_at
     or (new.circle_id is not null and new.circle_id is distinct from old.circle_id)
     or (new.actor_user_id is not null and new.actor_user_id is distinct from old.actor_user_id)
     or (new.subject_user_id is not null and new.subject_user_id is distinct from old.subject_user_id) then
    raise exception 'CIRCLE_CONSENT_LOG_APPEND_ONLY' using errcode = '55000';
  end if;
  return new;
end;
$$;
drop trigger if exists circle_consent_log_append_only on circle_consent_log;
create trigger circle_consent_log_append_only
  before update or delete on circle_consent_log
  for each row execute function circle_consent_log_append_only();
revoke all on function circle_consent_log_append_only() from public, anon, authenticated;

create table if not exists network_endorsements (
  endorser_user_id       uuid not null references users(id) on delete cascade,
  subject_user_id        uuid not null references users(id) on delete cascade,
  city_id                uuid not null references cities(id),
  endorser_consented_at  timestamptz not null default now(),
  endorser_revoked_at    timestamptz,
  subject_consented_at   timestamptz,
  subject_revoked_at     timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  primary key (endorser_user_id, subject_user_id),
  constraint network_endorsements_distinct check (endorser_user_id <> subject_user_id)
);
alter table network_endorsements enable row level security;
revoke all on table network_endorsements from public, anon, authenticated;
comment on table network_endorsements is
  'WR-64 (ADR 0326): تزكيةٌ اختياريّةٌ بموافقتينِ منفصلتينِ قابلتينِ للسحب — ليست ضمانًا للسلامة ولا ضمانًا ماليًّا.';

-- ── المساعِدات ──────────────────────────────────────────────────────────────

/**
 * الشخصُ الظاهرُ للسائلِ بمعرّفِه القانونيّ، أو `null`. عبارةٌ واحدةٌ مُرشِّحة: مجهولٌ ومحجوبٌ
 * وممحوٌّ وطاقمٌ ومَن حظرَ السائلَ كلُّها `null` بلا تفريق.
 */
create or replace function network_visible_target(p_viewer uuid, p_code text)
returns uuid language sql stable security definer set search_path = public, pg_temp
as $$
  select u.id
    from wasla_identities wi
    join users u on u.id = wi.user_id
   where wi.wasla_code = p_code
     and u.is_blocked = false
     and u.erased_at is null
     and u.role in ('rider', 'driver')
     and not exists (
       select 1 from network_relationships nr
        where nr.owner_user_id = u.id and nr.counterpart_user_id = p_viewer and nr.state = 'blocked'
     )
$$;
revoke all on function network_visible_target(uuid, text) from public, anon, authenticated;

/** طلباتٌ بينَ الاثنينِ في الاتّجاهين: `completed` مكتملة، و`active` جارية. */
create or replace function network_order_counts(p_a uuid, p_b uuid)
returns table (completed integer, active integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*) filter (where o.status = 'completed')::integer,
         count(*) filter (where o.status in ('matched', 'in_progress'))::integer
    from orders o
    join riders r on r.id = o.rider_id
    join drivers d on d.id = o.assigned_driver_id
   where (r.user_id = p_a and d.user_id = p_b) or (r.user_id = p_b and d.user_id = p_a)
$$;
revoke all on function network_order_counts(uuid, uuid) from public, anon, authenticated;

/** عضويّةٌ نشطةٌ مشتركة: أحدُهما يملكُ دائرةً الآخرُ نشطٌ فيها، أو كلاهما نشطٌ في دائرةٍ واحدة. */
create or replace function network_share_circle(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from circles c join circle_members m on m.circle_id = c.id and m.status = 'active'
     where (c.owner_user_id = p_a and m.member_user_id = p_b)
        or (c.owner_user_id = p_b and m.member_user_id = p_a)
  ) or exists (
    select 1 from circle_members m1 join circle_members m2 on m2.circle_id = m1.circle_id
     where m1.member_user_id = p_a and m1.status = 'active'
       and m2.member_user_id = p_b and m2.status = 'active'
  )
$$;
revoke all on function network_share_circle(uuid, uuid) from public, anon, authenticated;

/** المستوى الفعّالُ كما يراه `p_viewer` تجاهَ `p_target` — بالأولويّةِ الثابتةِ أعلاه. */
create or replace function network_relationship_level(p_viewer uuid, p_target uuid)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_state text;
  v_completed integer;
  v_active integer;
begin
  select nr.state into v_state from network_relationships nr
   where nr.owner_user_id = p_viewer and nr.counterpart_user_id = p_target;
  if v_state = 'blocked' then return 'BLOCKED'; end if;
  if v_state = 'restricted' then return 'RESTRICTED'; end if;
  select oc.completed, oc.active into v_completed, v_active from network_order_counts(p_viewer, p_target) oc;
  if coalesce(v_active, 0) > 0 then return 'ACTIVE_ENGAGEMENT'; end if;
  if network_share_circle(p_viewer, p_target) then return 'CIRCLE_MEMBER'; end if;
  if coalesce(v_completed, 0) > 0 then return 'VERIFIED_COUNTERPART'; end if;
  if exists (
    select 1 from circles c join circle_members m on m.circle_id = c.id
     where m.status = 'invited' and m.expires_at > now()
       and ((c.owner_user_id = p_viewer and m.member_user_id = p_target)
         or (c.owner_user_id = p_target and m.member_user_id = p_viewer and not m.hidden_from_member))
  ) then return 'REQUEST_PENDING'; end if;
  if v_state = 'saved' then return 'SAVED_CONTACT'; end if;
  return 'NONE';
end;
$$;
revoke all on function network_relationship_level(uuid, uuid) from public, anon, authenticated;

create or replace function network_first_name(p_full_name text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select nullif(left(split_part(btrim(coalesce(p_full_name, '')), ' ', 1), 40), '') $$;
revoke all on function network_first_name(text) from public, anon, authenticated;

-- ── القراءات ────────────────────────────────────────────────────────────────

/**
 * بطاقةُ الثقةِ بطبقاتِها الثلاثِ المنفصلة. `{found:false}` لكلِّ ما لا يظهرُ للسائل،
 * و`BLOCKED` من السائلِ يُعيدُ المستوى وحدَه بلا طبقات (البطاقةُ تُخفى كليًّا).
 */
create or replace function network_person(p_viewer uuid, p_code text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_target uuid;
  v_user users%rowtype;
  v_driver drivers%rowtype;
  v_rider riders%rowtype;
  v_level text;
  v_completed integer;
  v_endorsers jsonb;
  v_mine network_endorsements%rowtype;
  v_version integer;
begin
  if p_viewer is null or p_code is null then return jsonb_build_object('found', false); end if;
  v_target := network_visible_target(p_viewer, p_code);
  if v_target is null then return jsonb_build_object('found', false); end if;
  select wi.qr_token_version into v_version from wasla_identities wi where wi.user_id = v_target;
  if v_target = p_viewer then
    return jsonb_build_object('found', true, 'self', true, 'qr_token_version', v_version);
  end if;

  select * into v_user from users where id = v_target;
  v_level := network_relationship_level(p_viewer, v_target);
  if v_level = 'BLOCKED' then
    return jsonb_build_object('found', true, 'self', false, 'wasla_code', p_code,
      'qr_token_version', v_version, 'level', v_level, 'first_name', network_first_name(v_user.full_name), 'role', v_user.role::text);
  end if;

  select * into v_driver from drivers where user_id = v_target and v_user.role = 'driver';
  select * into v_rider from riders where user_id = v_target and v_user.role = 'rider';
  select oc.completed into v_completed from network_order_counts(p_viewer, v_target) oc;
  select * into v_mine from network_endorsements
   where endorser_user_id = p_viewer and subject_user_id = v_target and endorser_revoked_at is null;

  -- المزكّونَ الظاهرونَ للسائل: موافقتانِ قائمتانِ، والمزكّي في دائرةٍ نشطةٍ مشتركةٍ مع السائل،
  -- ولم يحظُرِ المزكّي السائلَ ولا العكس، والسائلُ نفسُه خارجَ القائمة (يظهرُ في `opt_in_endorsed_by_viewer`).
  select coalesce(jsonb_agg(jsonb_build_object('display_name', network_first_name(eu.full_name))
                            order by ne.subject_consented_at), '[]'::jsonb)
    into v_endorsers
    from network_endorsements ne
    join users eu on eu.id = ne.endorser_user_id and eu.erased_at is null and eu.is_blocked = false
   where ne.subject_user_id = v_target
     and ne.endorser_user_id <> p_viewer
     and ne.endorser_revoked_at is null
     and ne.subject_consented_at is not null and ne.subject_revoked_at is null
     and network_share_circle(p_viewer, ne.endorser_user_id)
     and not exists (select 1 from network_relationships b
                      where b.state = 'blocked'
                        and ((b.owner_user_id = p_viewer and b.counterpart_user_id = ne.endorser_user_id)
                          or (b.owner_user_id = ne.endorser_user_id and b.counterpart_user_id = p_viewer)));

  return jsonb_build_object(
    'found', true,
    'self', false,
    'wasla_code', p_code,
    'qr_token_version', v_version,
    'first_name', network_first_name(v_user.full_name),
    'role', v_user.role::text,
    'level', v_level,
    'city_name_ar', (select c.name_ar from cities c where c.id = v_user.city_id),
    'city_name_en', (select c.name_en from cities c where c.id = v_user.city_id),
    'official_verification', jsonb_build_object(
      'verified', coalesce(v_driver.verification_status = 'verified', false),
      'vehicle_summary', case when v_driver.verification_status = 'verified' then v_driver.vehicle_type::text end
    ),
    'track_record', jsonb_build_object(
      'role_scope', v_user.role::text,
      'completed_count_with_viewer', coalesce(v_completed, 0),
      'rating_average', case when v_user.role = 'driver' then v_driver.rating_average else v_rider.rating_average end,
      'rating_count', coalesce(case when v_user.role = 'driver' then v_driver.rating_count else v_rider.rating_count end, 0)
    ),
    'endorsement', jsonb_build_object(
      'opt_in_endorsed_by_viewer', v_mine.endorser_user_id is not null,
      'endorsed_by_circle_members', v_endorsers
    ),
    'can_endorse', v_level in ('CIRCLE_MEMBER', 'VERIFIED_COUNTERPART', 'ACTIVE_ENGAGEMENT')
  );
end;
$$;
revoke all on function network_person(uuid, text) from public, anon, authenticated;
grant execute on function network_person(uuid, text) to service_role;

/** «شبكتي»: الجهاتُ والدوائرُ والدعواتُ الواردةُ والتزكياتُ والحصص — لصاحبِها وحدَه. */
create or replace function network_overview(p_viewer uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'wasla_code', wi.wasla_code, 'first_name', network_first_name(u.full_name),
        'role', u.role::text, 'state', nr.state, 'updated_at', nr.updated_at
      ) order by nr.updated_at desc)
        from network_relationships nr
        join users u on u.id = nr.counterpart_user_id and u.erased_at is null
        join wasla_identities wi on wi.user_id = u.id
       where nr.owner_user_id = p_viewer
         -- No Block Oracle: مَن حظرَني يغيبُ عن جهاتي كما يغيبُ الممحوّ — وإلّا ظهرَ هنا وغابَ عن البطاقة.
         and not exists (select 1 from network_relationships b
                          where b.owner_user_id = u.id and b.counterpart_user_id = p_viewer
                            and b.state = 'blocked')), '[]'::jsonb),
    'circles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'is_owner', c.owner_user_id = p_viewer,
        'active_members', (select count(*) from circle_members m where m.circle_id = c.id and m.status = 'active'),
        'pending_invites', case when c.owner_user_id = p_viewer then
          (select count(*) from circle_members m where m.circle_id = c.id and m.status = 'invited' and m.expires_at > now())
          else null end,
        'created_at', c.created_at
      ) order by c.created_at)
        from circles c
       where c.owner_user_id = p_viewer
          or exists (select 1 from circle_members m where m.circle_id = c.id
                      and m.member_user_id = p_viewer and m.status = 'active')), '[]'::jsonb),
    'incoming_invites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'circle_id', c.id, 'circle_name', c.name,
        'inviter_first_name', network_first_name(o.full_name),
        'note', m.note, 'expires_at', m.expires_at
      ) order by m.invited_at desc)
        from circle_members m
        join circles c on c.id = m.circle_id
        join users o on o.id = c.owner_user_id and o.erased_at is null and o.is_blocked = false
       where m.member_user_id = p_viewer and m.status = 'invited'
         and m.expires_at > now() and not m.hidden_from_member), '[]'::jsonb),
    'endorsements_received', coalesce((
      select jsonb_agg(jsonb_build_object(
        'wasla_code', wi.wasla_code, 'first_name', network_first_name(u.full_name),
        'displayed', ne.subject_consented_at is not null and ne.subject_revoked_at is null,
        'endorsed_at', ne.endorser_consented_at
      ) order by ne.endorser_consented_at desc)
        from network_endorsements ne
        join users u on u.id = ne.endorser_user_id and u.erased_at is null
        join wasla_identities wi on wi.user_id = u.id
       where ne.subject_user_id = p_viewer and ne.endorser_revoked_at is null), '[]'::jsonb),
    'endorsements_given', coalesce((
      select jsonb_agg(jsonb_build_object(
        'wasla_code', wi.wasla_code, 'first_name', network_first_name(u.full_name),
        'endorsed_at', ne.endorser_consented_at
      ) order by ne.endorser_consented_at desc)
        from network_endorsements ne
        join users u on u.id = ne.subject_user_id and u.erased_at is null
        join wasla_identities wi on wi.user_id = u.id
       where ne.endorser_user_id = p_viewer and ne.endorser_revoked_at is null), '[]'::jsonb),
    'limits', jsonb_build_object(
      'circles_max', 20, 'members_per_circle_max', 50, 'invites_per_day_max', 20,
      'circles_owned', (select count(*) from circles c where c.owner_user_id = p_viewer),
      'invites_last_24h', (select count(*) from circle_consent_log l
                            where l.actor_user_id = p_viewer and l.action = 'circle.invite'
                              and l.created_at > now() - interval '24 hours')
    )
  )
$$;
revoke all on function network_overview(uuid) from public, anon, authenticated;
grant execute on function network_overview(uuid) to service_role;

/** تفاصيلُ دائرةٍ لمالكِها أو لعضوٍ نشطٍ فيها، وإلّا `{found:false}`. المدعوّونَ للمالكِ وحدَه. */
create or replace function network_circle(p_viewer uuid, p_circle uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_circle circles%rowtype;
  v_owner boolean;
  v_policy text;
begin
  select * into v_circle from circles where id = p_circle;
  if not found then return jsonb_build_object('found', false); end if;
  v_owner := v_circle.owner_user_id = p_viewer;
  select m.notification_policy into v_policy from circle_members m
   where m.circle_id = p_circle and m.member_user_id = p_viewer and m.status = 'active';
  if not v_owner and v_policy is null then return jsonb_build_object('found', false); end if;
  return jsonb_build_object(
    'found', true,
    'circle', jsonb_build_object(
      'id', v_circle.id, 'name', v_circle.name, 'is_owner', v_owner,
      'owner_first_name', (select network_first_name(u.full_name) from users u where u.id = v_circle.owner_user_id),
      'my_notification_policy', v_policy,
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'wasla_code', wi.wasla_code, 'first_name', network_first_name(u.full_name),
          'role', u.role::text, 'status', m.status,
          'expires_at', case when m.status = 'invited' then m.expires_at end
        ) order by m.status, m.joined_at nulls last, m.invited_at)
          from circle_members m
          join users u on u.id = m.member_user_id and u.erased_at is null
          join wasla_identities wi on wi.user_id = u.id
         where m.circle_id = p_circle
           and (m.status = 'active' or (v_owner and m.expires_at > now()))
           -- No Block Oracle: عضوٌ حظرَ السائلَ يغيبُ عنه في دائرةِ ثالثٍ كما يغيبُ عن بطاقتِه.
           and not exists (select 1 from network_relationships b
                            where b.owner_user_id = m.member_user_id and b.counterpart_user_id = p_viewer
                              and b.state = 'blocked')), '[]'::jsonb)
    )
  );
end;
$$;
revoke all on function network_circle(uuid, uuid) from public, anon, authenticated;
grant execute on function network_circle(uuid, uuid) to service_role;

-- ── الأوامر ────────────────────────────────────────────────────────────────

/**
 * كلُّ كتابةٍ في الشبكةِ نداءٌ واحدٌ: `p_command` من قائمةٍ مغلقة و`p_args` مُتحقَّقٌ منها في
 * طبقةِ التطبيقِ ثمَّ هنا. الجوابُ `{ok:true,…}` أو `{ok:false, reason}`؛ و`reason = 'NOT_FOUND'`
 * لكلِّ شخصٍ لا يظهرُ للسائل (`network_visible_target`) — والبوّابةُ تُعيدُه `{found:false}`.
 */
create or replace function network_command(p_viewer uuid, p_command text, p_args jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_me users%rowtype;
  v_target uuid;
  v_circle circles%rowtype;
  v_member circle_members%rowtype;
  v_state text;
  v_count integer;
  v_id uuid;
  v_hidden boolean;
  v_level text;
  v_action text;
begin
  select * into v_me from users where id = p_viewer for update;
  if not found or v_me.erased_at is not null or v_me.is_blocked then
    return jsonb_build_object('ok', false, 'reason', 'ACTOR_UNAVAILABLE');
  end if;

  if p_args ? 'wasla_code' then
    v_target := network_visible_target(p_viewer, p_args->>'wasla_code');
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
    if v_target = p_viewer then return jsonb_build_object('ok', false, 'reason', 'SELF'); end if;
  end if;

  if p_args ? 'circle_id' then
    begin
      v_id := (p_args->>'circle_id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND');
    end;
    select * into v_circle from circles where id = v_id for update;
    if not found then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
  end if;

  case p_command
  -- ── العلاقاتُ الإراديّة ──
  when 'relationship.set' then
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'INVALID'); end if;
    v_state := p_args->>'state';
    if v_state = 'none' then
      delete from network_relationships where owner_user_id = p_viewer and counterpart_user_id = v_target;
      v_action := 'relationship.cleared';
    elsif v_state in ('saved', 'restricted', 'blocked') then
      insert into network_relationships (owner_user_id, counterpart_user_id, city_id, state)
      values (p_viewer, v_target, v_me.city_id, v_state)
      on conflict (owner_user_id, counterpart_user_id)
        do update set state = excluded.state, updated_at = now();
      v_action := 'relationship.' || v_state;
      if v_state = 'blocked' then
        -- الحظرُ يقطعُ كلَّ صلةٍ قائمة: العضويّاتُ والدعواتُ بينَهما في الاتّجاهين، والتزكياتُ في الاتّجاهين.
        delete from circle_members m using circles c
         where m.circle_id = c.id
           and ((c.owner_user_id = p_viewer and m.member_user_id = v_target)
             or (c.owner_user_id = v_target and m.member_user_id = p_viewer));
        delete from network_endorsements
         where (endorser_user_id = p_viewer and subject_user_id = v_target)
            or (endorser_user_id = v_target and subject_user_id = p_viewer);
      elsif v_state = 'restricted' then
        -- التقييدُ يُخفي دعواتِه الواردةَ عنّي ولا يُخبرُه بشيء.
        update circle_members m set hidden_from_member = true
          from circles c
         where m.circle_id = c.id and c.owner_user_id = v_target
           and m.member_user_id = p_viewer and m.status = 'invited';
      end if;
    else
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end if;
    insert into circle_consent_log (city_id, actor_user_id, subject_user_id, action)
    values (v_me.city_id, p_viewer, v_target, v_action);
    return jsonb_build_object('ok', true, 'level', network_relationship_level(p_viewer, v_target));

  -- ── الدوائر ──
  when 'circle.create' then
    select count(*) into v_count from circles where owner_user_id = p_viewer;
    if v_count >= 20 then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_LIMIT'); end if;
    insert into circles (owner_user_id, city_id, name)
    values (p_viewer, v_me.city_id, btrim(p_args->>'name'))
    returning * into v_circle;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, 'circle.create');
    return jsonb_build_object('ok', true, 'circle_id', v_circle.id);

  when 'circle.delete' then
    if v_circle.id is null or v_circle.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND');
    end if;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, 'circle.delete');
    delete from circles where id = v_circle.id;
    return jsonb_build_object('ok', true);

  when 'circle.invite' then
    if v_circle.id is null or v_circle.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND');
    end if;
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'INVALID'); end if;
    v_level := network_relationship_level(p_viewer, v_target);
    if v_level in ('BLOCKED', 'RESTRICTED') then
      return jsonb_build_object('ok', false, 'reason', 'NOT_ELIGIBLE');
    end if;
    select * into v_member from circle_members where circle_id = v_circle.id and member_user_id = v_target;
    if v_member.status = 'active' then return jsonb_build_object('ok', false, 'reason', 'ALREADY_MEMBER'); end if;
    if v_member.status = 'invited' and v_member.expires_at > now() then
      return jsonb_build_object('ok', false, 'reason', 'ALREADY_INVITED');
    end if;
    select count(*) into v_count from circle_members
     where circle_id = v_circle.id and (status = 'active' or expires_at > now());
    if v_count >= 50 then return jsonb_build_object('ok', false, 'reason', 'MEMBER_LIMIT'); end if;
    select count(*) into v_count from circle_consent_log
     where actor_user_id = p_viewer and action = 'circle.invite' and created_at > now() - interval '24 hours';
    if v_count >= 20 then return jsonb_build_object('ok', false, 'reason', 'DAILY_INVITE_LIMIT'); end if;
    -- مَن قيّدَ الداعيَ لا يرى الدعوة، والداعي يراها «قائمةً» كأيِّ دعوة (لا يُكشَفُ التقييد).
    v_hidden := exists (select 1 from network_relationships nr
                         where nr.owner_user_id = v_target and nr.counterpart_user_id = p_viewer
                           and nr.state = 'restricted');
    insert into circle_members (circle_id, member_user_id, city_id, status, invited_by_user_id, note,
                                hidden_from_member, invited_at, expires_at)
    values (v_circle.id, v_target, v_circle.city_id, 'invited', p_viewer,
            nullif(btrim(coalesce(p_args->>'note', '')), ''), v_hidden, now(), now() + interval '7 days')
    on conflict (circle_id, member_user_id) do update
      set status = 'invited', invited_by_user_id = excluded.invited_by_user_id, note = excluded.note,
          hidden_from_member = excluded.hidden_from_member, invited_at = now(),
          expires_at = excluded.expires_at, joined_at = null;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, subject_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, v_target, 'circle.invite');
    return jsonb_build_object('ok', true);

  when 'circle.respond' then
    if v_circle.id is null then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
    select * into v_member from circle_members
     where circle_id = v_circle.id and member_user_id = p_viewer and status = 'invited'
       and expires_at > now() and not hidden_from_member
     for update;
    if not found then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
    if p_args->>'action' = 'accept' then
      update circle_members set status = 'active', joined_at = now(), expires_at = null
       where circle_id = v_circle.id and member_user_id = p_viewer;
      v_action := 'circle.invite_accept';
    elsif p_args->>'action' = 'decline' then
      delete from circle_members where circle_id = v_circle.id and member_user_id = p_viewer;
      v_action := 'circle.invite_decline';
    else
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end if;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, subject_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, v_circle.owner_user_id, v_action);
    return jsonb_build_object('ok', true);

  when 'circle.leave' then
    if v_circle.id is null then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
    delete from circle_members where circle_id = v_circle.id and member_user_id = p_viewer and status = 'active';
    if not found then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, 'circle.leave');
    return jsonb_build_object('ok', true);

  when 'circle.remove_member' then
    if v_circle.id is null or v_circle.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND');
    end if;
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'INVALID'); end if;
    delete from circle_members where circle_id = v_circle.id and member_user_id = v_target;
    if not found then return jsonb_build_object('ok', false, 'reason', 'NOT_A_MEMBER'); end if;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, subject_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, v_target, 'circle.member_remove');
    return jsonb_build_object('ok', true);

  when 'circle.notification_policy' then
    if v_circle.id is null then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
    if coalesce(p_args->>'policy', '') not in ('all', 'important', 'none') then
      return jsonb_build_object('ok', false, 'reason', 'INVALID');
    end if;
    update circle_members set notification_policy = p_args->>'policy'
     where circle_id = v_circle.id and member_user_id = p_viewer and status = 'active';
    if not found then return jsonb_build_object('ok', false, 'reason', 'CIRCLE_NOT_FOUND'); end if;
    insert into circle_consent_log (city_id, circle_id, actor_user_id, action)
    values (v_me.city_id, v_circle.id, p_viewer, 'circle.notification_policy');
    return jsonb_build_object('ok', true);

  -- ── التزكيات: موافقةُ المزكّي (`give`/`revoke`) منفصلةٌ عن موافقةِ صاحبِ الملفِّ (`display`/`hide`) ──
  when 'endorsement.give' then
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'INVALID'); end if;
    v_level := network_relationship_level(p_viewer, v_target);
    if v_level not in ('CIRCLE_MEMBER', 'VERIFIED_COUNTERPART', 'ACTIVE_ENGAGEMENT') then
      return jsonb_build_object('ok', false, 'reason', 'NOT_ELIGIBLE');
    end if;
    if exists (select 1 from network_relationships nr
                where nr.owner_user_id = v_target and nr.counterpart_user_id = p_viewer
                  and nr.state = 'restricted') then
      -- مَن قيّدَني لا تصلُه تزكيتي — والجوابُ نفسُه بلا كشفٍ للتقييد.
      return jsonb_build_object('ok', true);
    end if;
    -- إعادةُ التزكيةِ بعدَ سحبِها تطلبُ موافقةَ صاحبِ الملفِّ من جديد.
    insert into network_endorsements (endorser_user_id, subject_user_id, city_id)
    values (p_viewer, v_target, v_me.city_id)
    on conflict (endorser_user_id, subject_user_id) do update
      set endorser_consented_at = case when network_endorsements.endorser_revoked_at is null
                                       then network_endorsements.endorser_consented_at else now() end,
          subject_consented_at  = case when network_endorsements.endorser_revoked_at is null
                                       then network_endorsements.subject_consented_at else null end,
          subject_revoked_at    = case when network_endorsements.endorser_revoked_at is null
                                       then network_endorsements.subject_revoked_at else null end,
          endorser_revoked_at = null, updated_at = now();
    insert into circle_consent_log (city_id, actor_user_id, subject_user_id, action)
    values (v_me.city_id, p_viewer, v_target, 'endorsement.give');
    return jsonb_build_object('ok', true);

  when 'endorsement.revoke' then
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'INVALID'); end if;
    update network_endorsements set endorser_revoked_at = now(), updated_at = now()
     where endorser_user_id = p_viewer and subject_user_id = v_target and endorser_revoked_at is null;
    if found then
      insert into circle_consent_log (city_id, actor_user_id, subject_user_id, action)
      values (v_me.city_id, p_viewer, v_target, 'endorsement.revoke');
    end if;
    return jsonb_build_object('ok', true);

  when 'endorsement.display', 'endorsement.hide' then
    if v_target is null then return jsonb_build_object('ok', false, 'reason', 'INVALID'); end if;
    update network_endorsements
       set subject_consented_at = case when p_command = 'endorsement.display' then now() else subject_consented_at end,
           subject_revoked_at   = case when p_command = 'endorsement.display' then null else now() end,
           updated_at = now()
     where endorser_user_id = v_target and subject_user_id = p_viewer and endorser_revoked_at is null;
    if not found then return jsonb_build_object('ok', false, 'reason', 'ENDORSEMENT_NOT_FOUND'); end if;
    insert into circle_consent_log (city_id, actor_user_id, subject_user_id, action)
    values (v_me.city_id, p_viewer, v_target, p_command);
    return jsonb_build_object('ok', true);

  else
    return jsonb_build_object('ok', false, 'reason', 'INVALID');
  end case;
end;
$$;
revoke all on function network_command(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function network_command(uuid, text, jsonb) to service_role;
