-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-66 (ADR 0328) — رحلاتُ الدائرةِ المتكرّرة `MobilityRoutineModule` (المرحلة 1B).
--   خمسةُ جداولَ جديدةٍ بتصنيفِ `CORE` ووجهةِ `MOVE_TO_CORE`، ودالّتانِ `security definer`
--   يناديهما دورُ الخدمةِ (البوّابة) وحدَه:
--     - `managed_dependents`          — تابعٌ مُدارٌ (طفلٌ أو مُسِنٌّ بلا حساب): اسمٌ أوّلُ وحدَه.
--     - `mobility_routines`           — جدولٌ أسبوعيٌّ يملكُه صاحبُ دائرةٍ، بسائقٍ من دائرتِه.
--     - `mobility_routine_passengers` — ركّابُ الجدول: عضوٌ نشطٌ أو تابعٌ مُدار، أحدُهما بالضبط.
--     - `mobility_routine_days`       — يومُ الخدمةِ وحالتُه (آلةُ الحالةِ اليوميّة).
--     - `trip_status_viewers`         — مَن يرى حالةَ الرحلةِ في نافذتِها وحدَها، بموافقةٍ مُسجَّلة.
--
-- ## آلةُ الحالةِ اليوميّة (نسختُها الصرفةُ في `packages/domain/mobility/routine-day.ts`)
--   `SCHEDULED` ← (قبلَ النافذةِ بـ180 دقيقة) `CHECKIN_OPEN` ← تأكيدُ الصباحِ من المالك:
--   حاضرٌ (`present = true`) فيؤكّدُ السائقُ `DRIVER_CONFIRMED` ثمَّ `COMPLETED`، أو غائبٌ
--   فـ`SKIPPED`. واعتذارُ السائقِ الطارئُ بسببٍ من `CHECKIN_OPEN` أو `DRIVER_CONFIRMED` يُسلِّمُ
--   اليومَ إلى Wasla Move (`HANDED_OFF_TO_MOVE`) ويُعيدُ نيّةَ طلبٍ مُعبّأةً يُرسلُها المالكُ عبرَ
--   `POST /v1/rides` القائمِ نفسِه (لا إعادةَ بناءٍ لـMove)، ثمَّ يربطُ الطلبَ بـ`day.link_move_order`.
--   والمالكُ يُلغي أيَّ يومٍ غيرِ منتهٍ بسببٍ (`CANCELLED_WITH_REASON`). ونافذةٌ انقضت بلا تأكيدٍ
--   تصيرُ `SKIPPED` عندَ أوّلِ قراءة. الأيّامُ تُنشأُ كسولةً متساويةَ القوّةِ (`on conflict do nothing`)
--   ليومِ الرياضِ الجاري وحدَه عندَ القراءة — لا عاملَ جديدًا ولا جدولةَ في الخلفيّة.
--
-- ## منعُ تداخلِ نافذتينِ للسائق
--   لا جدولانِ نشطانِ لسائقٍ واحدٍ يشتركانِ في يومٍ من الأسبوعِ وتتقاطعُ نافذتاهما بالدقائق
--   (`mobility_driver_overlaps`) — يُفحَصُ عندَ الإنشاءِ والاستئنافِ تحتَ قفلٍ استشاريٍّ على السائق،
--   وعندَ تأكيدِ اليومِ على الأيّامِ المؤكَّدةِ نفسِها. والنافذةُ لا تعبرُ منتصفَ الليل (قيد).
--
-- ## No Block Oracle وعزلُ الدائرة
--   الأشخاصُ بـ`wasla_code` عبرَ `network_visible_target`: المجهولُ والمحجوبُ ومَن حظرَ السائلَ سواء.
--   وكلُّ جدولٍ أو يومٍ لا يخصُّ السائلَ «غيرُ موجود» بالجوابِ نفسِه. وخروجُ السائقِ أو راكبٍ من
--   الدائرةِ (مغادرةٌ أو إزالةٌ أو حظرٌ يقطعُ العضويّة) يُنهي الجدولَ ويسحبُ مشاهدتَه بمشغِّل، وحظرٌ
--   بينَ السائقِ وراكبٍ يُنهيه كذلك. والمشاهدُ يرى الحالةَ والنافذةَ وحدَهما، قبلَ النافذةِ بـ30 دقيقةً
--   حتّى بعدَها بـ30، ولا يرى مكانًا ولا وصفًا ولا ركّابًا — الاسمُ الأوّلُ لمالكِ الجدولِ وحدَه.
--
-- الفهارسُ في هجراتٍ مستقلّةٍ بطورِ `index` بلا معاملة (CAP-007): `20261203120300…121000`.
-- وتوسيعُ أفعالِ `circle_consent_log` في `20261203120100` (contract) و`20261203120200` (validate).
-- الحالة: منفَّذ فعلياً — 2026-12-01.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/network/mobility-adapters.ts` عبرَ `/v1/network/mobility/*`.
--
-- ## التوافق
--   جداولُ ودوالُّ جديدةٌ ومشغّلانِ على `circle_members` و`network_relationships` لا يمسّانِ
--   إلّا الجداولَ الجديدة. الإصدارُ السابقُ من البوّابةِ لا يقرأُ شيئًا من هذا.
--
-- ## التراجع (آمن قبلَ أيِّ كتابةٍ حقيقيّة)
--   `drop trigger` للمشغّلين، ثمَّ `drop function` للدوالِّ، ثمَّ `drop table trip_status_viewers,
--   mobility_routine_days, mobility_routine_passengers, mobility_routines, managed_dependents;`
--   بعدَ إعادةِ البوّابةِ السابقةِ وإعادةِ `erase_my_account`/`export_my_data` من `20261201120700`.
-- ============================================================================

create table if not exists managed_dependents (
  id                uuid primary key default gen_random_uuid(),
  city_id           uuid not null references cities(id),
  guardian_user_id  uuid not null references users(id) on delete cascade,
  first_name        text not null check (length(btrim(first_name)) between 1 and 40),
  created_at        timestamptz not null default now()
);
alter table managed_dependents enable row level security;
revoke all on table managed_dependents from public, anon, authenticated;
comment on table managed_dependents is
  'WR-66 (ADR 0328): تابعٌ مُدارٌ بلا حساب — اسمٌ أوّلُ أو لقبٌ وحدَه، يملكُه وليُّه. CORE / MOVE_TO_CORE.';

create table if not exists mobility_routines (
  id              uuid primary key default gen_random_uuid(),
  city_id         uuid not null references cities(id),
  circle_id       uuid not null references circles(id) on delete cascade,
  owner_user_id   uuid not null references users(id) on delete cascade,
  driver_user_id  uuid not null references users(id) on delete cascade,
  label           text not null check (length(btrim(label)) between 1 and 60),
  pickup_lat      double precision not null check (pickup_lat between -90 and 90),
  pickup_lng      double precision not null check (pickup_lng between -180 and 180),
  pickup_label    text not null check (length(btrim(pickup_label)) between 1 and 80),
  dropoff_lat     double precision not null check (dropoff_lat between -90 and 90),
  dropoff_lng     double precision not null check (dropoff_lng between -180 and 180),
  dropoff_label   text not null check (length(btrim(dropoff_label)) between 1 and 80),
  weekdays        smallint not null check (weekdays between 1 and 127),
  pickup_time     time not null,
  window_minutes  smallint not null default 30 check (window_minutes between 10 and 120),
  status          text not null default 'active' check (status in ('active', 'paused', 'ended')),
  ended_reason    text check (ended_reason is null or ended_reason in ('OWNER', 'MEMBERSHIP_CHANGED')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint mobility_routines_window_same_day check (
    extract(epoch from pickup_time) / 60 + window_minutes <= 1440
  )
);
alter table mobility_routines enable row level security;
revoke all on table mobility_routines from public, anon, authenticated;
comment on table mobility_routines is
  'WR-66 (ADR 0328): جدولٌ أسبوعيٌّ (قناعُ أيّامٍ: الأحدُ 1 … السبتُ 64) بسائقٍ من الدائرة. CORE / MOVE_TO_CORE.';

create table if not exists mobility_routine_passengers (
  id                 uuid primary key default gen_random_uuid(),
  city_id            uuid not null references cities(id),
  routine_id         uuid not null references mobility_routines(id) on delete cascade,
  passenger_user_id  uuid references users(id) on delete cascade,
  dependent_id       uuid references managed_dependents(id) on delete cascade,
  created_at         timestamptz not null default now(),
  constraint mobility_routine_passengers_one_subject check (num_nonnulls(passenger_user_id, dependent_id) = 1),
  constraint mobility_routine_passengers_user_unique unique (routine_id, passenger_user_id),
  constraint mobility_routine_passengers_dependent_unique unique (routine_id, dependent_id)
);
alter table mobility_routine_passengers enable row level security;
revoke all on table mobility_routine_passengers from public, anon, authenticated;
comment on table mobility_routine_passengers is
  'WR-66 (ADR 0328): راكبُ الجدول — عضوٌ نشطٌ في الدائرةِ أو تابعٌ مُدارٌ للمالك، أحدُهما بالضبط. CORE / MOVE_TO_CORE.';

create table if not exists mobility_routine_days (
  id             uuid primary key default gen_random_uuid(),
  city_id        uuid not null references cities(id),
  routine_id     uuid not null references mobility_routines(id) on delete cascade,
  service_date   date not null,
  window_start   timestamptz not null,
  window_end     timestamptz not null,
  state          text not null default 'SCHEDULED' check (state in (
    'SCHEDULED', 'CHECKIN_OPEN', 'DRIVER_CONFIRMED', 'HANDED_OFF_TO_MOVE',
    'COMPLETED', 'SKIPPED', 'CANCELLED_WITH_REASON'
  )),
  present        boolean,
  reason         text check (reason is null or length(btrim(reason)) between 1 and 140),
  move_order_id  uuid references orders(id) on delete set null,
  updated_at     timestamptz not null default now(),
  constraint mobility_routine_days_unique unique (routine_id, service_date),
  constraint mobility_routine_days_window check (window_end > window_start)
);
alter table mobility_routine_days enable row level security;
revoke all on table mobility_routine_days from public, anon, authenticated;
comment on table mobility_routine_days is
  'WR-66 (ADR 0328): يومُ خدمةٍ واحدٌ لجدولٍ بحالتِه — يُنشأُ كسولًا متساويَ القوّة. CORE / MOVE_TO_CORE.';

create table if not exists trip_status_viewers (
  id              uuid primary key default gen_random_uuid(),
  city_id         uuid not null references cities(id),
  routine_id      uuid not null references mobility_routines(id) on delete cascade,
  viewer_user_id  uuid not null references users(id) on delete cascade,
  granted_at      timestamptz not null default now(),
  constraint trip_status_viewers_unique unique (routine_id, viewer_user_id)
);
alter table trip_status_viewers enable row level security;
revoke all on table trip_status_viewers from public, anon, authenticated;
comment on table trip_status_viewers is
  'WR-66 (ADR 0328): مشاهدُ الحالةِ في النافذةِ وحدَها — المنحُ والسحبُ في circle_consent_log. CORE / MOVE_TO_CORE.';

-- ── المساعِدات ──────────────────────────────────────────────────────────────

/** عضويّةٌ نشطةٌ في الدائرة، أو ملكيّتُها. */
create or replace function mobility_in_circle(p_circle uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from circles c where c.id = p_circle and c.owner_user_id = p_user)
      or exists (
        select 1 from circle_members m
         where m.circle_id = p_circle and m.member_user_id = p_user and m.status = 'active'
      )
$$;
revoke all on function mobility_in_circle(uuid, uuid) from public, anon, authenticated;

/** هل للسائقِ جدولٌ نشطٌ آخرُ يشتركُ في يومٍ وتتقاطعُ نافذتُه بالدقائق؟ */
create or replace function mobility_driver_overlaps(
  p_driver uuid, p_weekdays smallint, p_time time, p_minutes smallint, p_exclude uuid
)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from mobility_routines r
     where r.driver_user_id = p_driver
       and r.status = 'active'
       and r.id is distinct from p_exclude
       and (r.weekdays & p_weekdays) <> 0
       and extract(epoch from r.pickup_time) / 60 < extract(epoch from p_time) / 60 + p_minutes
       and extract(epoch from p_time) / 60 < extract(epoch from r.pickup_time) / 60 + r.window_minutes
  )
$$;
revoke all on function mobility_driver_overlaps(uuid, smallint, time, smallint, uuid) from public, anon, authenticated;

/**
 * يُنشئُ يومَ الرياضِ الجاري لكلِّ جدولٍ نشطٍ يمسُّ السائلَ ويُرحِّلُ حالاتِ الزمن:
 * `SCHEDULED` ← `CHECKIN_OPEN` قبلَ النافذةِ بـ180 دقيقة، وما انقضت نافذتُه بلا تأكيدٍ ← `SKIPPED`.
 */
create or replace function mobility_materialize_today(p_user uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_bit smallint := (1 << extract(dow from (now() at time zone 'Asia/Riyadh'))::integer)::smallint;
begin
  insert into mobility_routine_days (city_id, routine_id, service_date, window_start, window_end)
  select r.city_id, r.id, v_today,
         (v_today + r.pickup_time) at time zone 'Asia/Riyadh',
         (v_today + r.pickup_time) at time zone 'Asia/Riyadh' + make_interval(mins => r.window_minutes)
    from mobility_routines r
   where r.status = 'active' and (r.weekdays & v_bit) <> 0
     and (r.owner_user_id = p_user or r.driver_user_id = p_user
       or exists (select 1 from mobility_routine_passengers p where p.routine_id = r.id and p.passenger_user_id = p_user)
       or exists (select 1 from trip_status_viewers v where v.routine_id = r.id and v.viewer_user_id = p_user))
  on conflict (routine_id, service_date) do nothing;

  update mobility_routine_days d
     set state = case when now() >= d.window_end then 'SKIPPED' else 'CHECKIN_OPEN' end,
         updated_at = now()
    from mobility_routines r
   where r.id = d.routine_id and d.service_date = v_today
     and d.state in ('SCHEDULED', 'CHECKIN_OPEN')
     and (now() >= d.window_end or (d.state = 'SCHEDULED' and now() >= d.window_start - interval '180 minutes'))
     and (r.owner_user_id = p_user or r.driver_user_id = p_user
       or exists (select 1 from mobility_routine_passengers p where p.routine_id = r.id and p.passenger_user_id = p_user)
       or exists (select 1 from trip_status_viewers v where v.routine_id = r.id and v.viewer_user_id = p_user));
end;
$$;
revoke all on function mobility_materialize_today(uuid) from public, anon, authenticated;

/** الجدولُ كما يراه مالكُه أو سائقُه: لا معرّفاتٍ داخليّةً لأشخاص — رمزُ وصلةَ والاسمُ الأوّلُ وحدَهما. */
create or replace function mobility_routine_json(p_routine uuid, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'routine_id', r.id,
    'circle_id', r.circle_id,
    'role', case when r.owner_user_id = p_viewer then 'owner' else 'driver' end,
    'label', r.label,
    'status', r.status,
    'ended_reason', r.ended_reason,
    'weekdays', r.weekdays,
    'pickup_time', to_char(r.pickup_time, 'HH24:MI'),
    'window_minutes', r.window_minutes,
    'pickup', jsonb_build_object('lat', r.pickup_lat, 'lng', r.pickup_lng, 'label', r.pickup_label),
    'dropoff', jsonb_build_object('lat', r.dropoff_lat, 'lng', r.dropoff_lng, 'label', r.dropoff_label),
    'driver', jsonb_build_object(
      'wasla_code', wd.wasla_code, 'first_name', network_first_name(ud.full_name),
      'self', r.driver_user_id = p_viewer
    ),
    'passengers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', case when p.dependent_id is null then 'member' else 'dependent' end,
        'first_name', coalesce(md.first_name, network_first_name(up.full_name)),
        'wasla_code', wp.wasla_code,
        'dependent_id', case when r.owner_user_id = p_viewer then p.dependent_id end
      ) order by p.created_at)
        from mobility_routine_passengers p
        left join managed_dependents md on md.id = p.dependent_id
        left join users up on up.id = p.passenger_user_id
        left join wasla_identities wp on wp.user_id = p.passenger_user_id
       where p.routine_id = r.id
    ), '[]'::jsonb),
    'viewers', case when r.owner_user_id = p_viewer then coalesce((
      select jsonb_agg(jsonb_build_object('wasla_code', wv.wasla_code, 'first_name', network_first_name(uv.full_name))
             order by v.granted_at)
        from trip_status_viewers v
        join users uv on uv.id = v.viewer_user_id
        left join wasla_identities wv on wv.user_id = v.viewer_user_id
       where v.routine_id = r.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'today', (
      select jsonb_build_object(
        'day_id', d.id, 'service_date', d.service_date, 'state', d.state, 'present', d.present,
        'reason', d.reason, 'window_start', d.window_start, 'window_end', d.window_end,
        'move_order_linked', d.move_order_id is not null
      )
        from mobility_routine_days d
       where d.routine_id = r.id and d.service_date = (now() at time zone 'Asia/Riyadh')::date
    )
  )
    from mobility_routines r
    join users ud on ud.id = r.driver_user_id
    left join wasla_identities wd on wd.user_id = r.driver_user_id
   where r.id = p_routine
$$;
revoke all on function mobility_routine_json(uuid, uuid) from public, anon, authenticated;

-- ── القراءة ─────────────────────────────────────────────────────────────────

/**
 * نظرةُ التنقّلِ: توابعي، وجداولي مالكًا أو سائقًا (غيرُ المنتهية)، وما أُشاهدُه راكبًا أو
 * مشاهدًا في نافذتِه وحدَها — حالةٌ ونافذةٌ بلا مكانٍ ولا أسماء.
 */
create or replace function mobility_overview(p_viewer uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_me users%rowtype;
begin
  select * into v_me from users where id = p_viewer;
  if not found or v_me.erased_at is not null or v_me.is_blocked then
    return jsonb_build_object('ok', false, 'reason', 'ACTOR_UNAVAILABLE');
  end if;
  perform mobility_materialize_today(p_viewer);
  return jsonb_build_object(
    'ok', true,
    'dependents', coalesce((
      select jsonb_agg(jsonb_build_object('dependent_id', md.id, 'first_name', md.first_name) order by md.created_at)
        from managed_dependents md where md.guardian_user_id = p_viewer
    ), '[]'::jsonb),
    'routines', coalesce((
      select jsonb_agg(mobility_routine_json(r.id, p_viewer) order by r.created_at)
        from mobility_routines r
       where (r.owner_user_id = p_viewer or r.driver_user_id = p_viewer) and r.status <> 'ended'
    ), '[]'::jsonb),
    'watching', coalesce((
      select jsonb_agg(jsonb_build_object(
        'owner_first_name', network_first_name(uo.full_name), 'state', d.state,
        'window_start', d.window_start, 'window_end', d.window_end
      ) order by d.window_start)
        from mobility_routine_days d
        join mobility_routines r on r.id = d.routine_id
        join users uo on uo.id = r.owner_user_id
       where d.service_date = (now() at time zone 'Asia/Riyadh')::date
         and r.status = 'active'
         and r.owner_user_id <> p_viewer and r.driver_user_id <> p_viewer
         and now() between d.window_start - interval '30 minutes' and d.window_end + interval '30 minutes'
         and d.state in ('CHECKIN_OPEN', 'DRIVER_CONFIRMED', 'HANDED_OFF_TO_MOVE', 'COMPLETED')
         and (exists (select 1 from trip_status_viewers v where v.routine_id = r.id and v.viewer_user_id = p_viewer)
           or exists (select 1 from mobility_routine_passengers p where p.routine_id = r.id and p.passenger_user_id = p_viewer))
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function mobility_overview(uuid) from public, anon, authenticated;
grant execute on function mobility_overview(uuid) to service_role;

-- ── الكتابة: أمرٌ واحدٌ من قائمةٍ مغلقة ──────────────────────────────────────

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

  when 'day.link_move_order' then
    if v_day.id is null or v_routine.owner_user_id <> p_viewer then
      return jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND');
    end if;
    if v_day.state <> 'HANDED_OFF_TO_MOVE' or v_day.move_order_id is not null then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    begin
      v_id := (p_args->>'order_id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
    end;
    if not exists (
      select 1 from orders o join riders rd on rd.id = o.rider_id
       where o.id = v_id and rd.user_id = p_viewer and o.created_at >= v_day.updated_at - interval '5 minutes'
    ) then
      return jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
    end if;
    update mobility_routine_days set move_order_id = v_id, updated_at = now() where id = v_day.id;
    return jsonb_build_object('ok', true);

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

/** نيّةُ Wasla Move المُعبّأةُ ليومٍ سُلِّم: لمالكِه وحدَه وفي حالةِ التسليمِ وحدَها. */
create or replace function mobility_move_intent(p_viewer uuid, p_day uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select jsonb_build_object(
      'ok', true,
      'pickup', jsonb_build_object('lat', r.pickup_lat, 'lng', r.pickup_lng, 'label', r.pickup_label),
      'dropoff', jsonb_build_object('lat', r.dropoff_lat, 'lng', r.dropoff_lng, 'label', r.dropoff_label)
    )
      from mobility_routine_days d join mobility_routines r on r.id = d.routine_id
     where d.id = p_day and r.owner_user_id = p_viewer and d.state = 'HANDED_OFF_TO_MOVE'
  ), jsonb_build_object('ok', false, 'reason', 'DAY_NOT_FOUND'))
$$;
revoke all on function mobility_move_intent(uuid, uuid) from public, anon, authenticated;
grant execute on function mobility_move_intent(uuid, uuid) to service_role;

-- ── عزلُ الدائرة: خروجُ عضوٍ أو حظرٌ يُنهي ما يربطُه ─────────────────────────

-- طرفٌ في الجدول: مالكُه أو سائقُه أو راكبٌ بحسابٍ فيه (التابعُ المُدارُ بلا حسابٍ فلا يَحظُر ولا يُحظَر).
create or replace function mobility_routine_party(p_routine uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
           select 1 from mobility_routines r
            where r.id = p_routine and (r.owner_user_id = p_user or r.driver_user_id = p_user)
         )
      or exists (
           select 1 from mobility_routine_passengers p
            where p.routine_id = p_routine and p.passenger_user_id = p_user
         )
$$;
revoke all on function mobility_routine_party(uuid, uuid) from public, anon, authenticated;

-- حظرٌ في أيِّ اتّجاهٍ بينَ اثنين.
create or replace function mobility_blocked_between(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from network_relationships nr
     where nr.state = 'blocked'
       and ((nr.owner_user_id = p_a and nr.counterpart_user_id = p_b)
         or (nr.owner_user_id = p_b and nr.counterpart_user_id = p_a))
  )
$$;
revoke all on function mobility_blocked_between(uuid, uuid) from public, anon, authenticated;

-- سحبُ منحِ المشاهدةِ لجدولٍ (كلِّها، أو لمشاهدٍ واحد)، ويُشهَدُ لكلِّ منحةٍ مسحوبةٍ في `circle_consent_log`
-- بـ`mobility.viewer_revoke`؛ والفاعلُ فارغٌ لأنَّ السحبَ هنا من النظامِ لا من يدِ أحد.
create or replace function mobility_revoke_viewers(p_routine uuid, p_viewer uuid)
returns integer language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  with gone as (
    delete from trip_status_viewers v
     where v.routine_id = p_routine and (p_viewer is null or v.viewer_user_id = p_viewer)
    returning v.city_id, v.viewer_user_id
  ), logged as (
    insert into circle_consent_log (city_id, circle_id, actor_user_id, subject_user_id, action)
    select g.city_id, r.circle_id, null, g.viewer_user_id, 'mobility.viewer_revoke'
      from gone g join mobility_routines r on r.id = p_routine
    returning 1
  )
  select count(*) into v_count from logged;
  return v_count;
end;
$$;
revoke all on function mobility_revoke_viewers(uuid, uuid) from public, anon, authenticated;

-- انتهاءُ الجدولِ بأيِّ سببٍ (المالك، أو خروجُ عضو، أو حظر) يسحبُ كلَّ منحِ مشاهدتِه فورًا.
create or replace function mobility_on_routine_ended()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.status = 'ended' and old.status <> 'ended' then
    perform mobility_revoke_viewers(new.id, null);
  end if;
  return new;
end;
$$;
revoke all on function mobility_on_routine_ended() from public, anon, authenticated;
drop trigger if exists mobility_on_routine_ended on mobility_routines;
create trigger mobility_on_routine_ended
  after update of status on mobility_routines
  for each row execute function mobility_on_routine_ended();

create or replace function mobility_on_member_removed()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if old.status <> 'active' then return old; end if;
  update mobility_routines r
     set status = 'ended', ended_reason = 'MEMBERSHIP_CHANGED', updated_at = now()
   where r.circle_id = old.circle_id and r.status <> 'ended'
     and (r.driver_user_id = old.member_user_id
       or exists (select 1 from mobility_routine_passengers p
                   where p.routine_id = r.id and p.passenger_user_id = old.member_user_id));
  perform mobility_revoke_viewers(r.id, old.member_user_id)
     from mobility_routines r
    where r.circle_id = old.circle_id
      and exists (select 1 from trip_status_viewers v
                   where v.routine_id = r.id and v.viewer_user_id = old.member_user_id);
  return old;
end;
$$;
revoke all on function mobility_on_member_removed() from public, anon, authenticated;
drop trigger if exists mobility_on_member_removed on circle_members;
create trigger mobility_on_member_removed
  after delete on circle_members
  for each row execute function mobility_on_member_removed();

-- الحظرُ في أيِّ اتّجاهٍ بينَ طرفَين في الجدولِ (مالك↔سائق · مالك↔راكب · سائق↔راكب) يُنهيه، ومشغِّلُ الانتهاءِ
-- يسحبُ منحَ مشاهدتِه. والحظرُ بينَ المشاهدِ والمالكِ أو السائقِ في أيِّ اتّجاهٍ يسحبُ منحتَه وحدَها.
create or replace function mobility_on_block()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.state <> 'blocked' then return new; end if;
  update mobility_routines r
     set status = 'ended', ended_reason = 'MEMBERSHIP_CHANGED', updated_at = now()
   where r.status <> 'ended'
     and mobility_routine_party(r.id, new.owner_user_id)
     and mobility_routine_party(r.id, new.counterpart_user_id);
  perform mobility_revoke_viewers(r.id, v.viewer_user_id)
     from mobility_routines r
     join trip_status_viewers v on v.routine_id = r.id
    where (v.viewer_user_id = new.owner_user_id
           and new.counterpart_user_id in (r.owner_user_id, r.driver_user_id))
       or (v.viewer_user_id = new.counterpart_user_id
           and new.owner_user_id in (r.owner_user_id, r.driver_user_id));
  return new;
end;
$$;
revoke all on function mobility_on_block() from public, anon, authenticated;
drop trigger if exists mobility_on_block on network_relationships;
create trigger mobility_on_block
  after insert or update of state on network_relationships
  for each row execute function mobility_on_block();
