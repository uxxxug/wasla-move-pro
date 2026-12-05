-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-65 (ADR 0327) — «اطلب من دائرتي أولًا» (المرحلة 1A، PR 4 · الشاشة 06).
--   جولةُ أولويّةٍ رقمُها 0 تُعرَضُ فيها الرحلةُ على سائقي دوائرِ الراكبِ المتاحينَ وحدَهم مدّةَ
--   20 ثانيةً ثابتةً، ثمَّ ينتقلُ الطلبُ إلى السوقِ العامّ بالجولةِ 1 المعتادةِ دونَ أن تُخصَمَ
--   الجولةُ 0 من `max_broadcast_rounds` (لا يتغيّرُ `broadcast_round` بفتحِها).
--
-- ## صفرُ قراءاتٍ إضافيّةٍ على المسارِ العاديّ
--   الطلبُ بلا الخيارِ لا يمسُّ جدولًا جديدًا: العمودُ `orders.circle_priority_until` في صفِّ
--   الطلبِ نفسِه الذي يقرؤه `open_offer_round` ويحدّثُه أصلًا، وقيمتُه `null` فيه. ولا تُنادى
--   `open_circle_priority_round` إلّا حينَ يطلبُ الراكبُ الخيارَ صراحةً.
--
-- ## الخادمُ هوَ الحَكَم (Server-Authoritative · Fail-Closed)
--   - من هم سائقو الدائرة؟ دالّةٌ واحدةٌ (`circle_first_drivers`) يقرؤها العدُّ الحيُّ وفتحُ
--     الجولةِ معًا، فالعددُ المعروضُ للراكبِ هوَ عددُ من سيصلُهم العرضُ لحظتَها لا تقديرٌ.
--   - مهلةُ الأولويّةِ ثابتةٌ في القاعدة (20 ثانية) لا وسيطٌ يرسلُه العميل.
--   - الحظرُ في أيِّ اتّجاهٍ يُسقِطُ السائقَ بصمت (No Block Oracle): لا يُعَدُّ ولا يُعرَض.
--   - فحصُ الأهليّةِ النهائيُّ للسائقِ في `claim_ride` لحظةَ القبولِ كما هوَ لكلِّ عرض.
--
-- الحالة: منفَّذ فعلياً — 2026-11-30.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/network/circle-first-adapters.ts`.
-- ============================================================================

alter table orders add column if not exists circle_priority_until timestamptz;

comment on column orders.circle_priority_until is
  'WR-65 (ADR 0327): نهايةُ جولةِ أولويّةِ الدائرةِ (الجولة 0). قبلَها لا تُفتَحُ الجولةُ 1 العامّة. null = لا أولويّة.';

/**
 * سائقو دوائرِ الراكبِ المؤهَّلونَ لعرضِ طلبٍ من هذه الخدمةِ في هذه اللحظة. عضويّةٌ **نشطةٌ**
 * في دائرةٍ **يملكُها الراكب** في مدينتِه، وسائقٌ موثَّقٌ متاحٌ غيرُ محجوبٍ ولا ممحوٍّ ولا محجوبٍ
 * بوثيقة، ويقدّمُ الخدمة، ولا حظرَ بينَهما في أيِّ اتّجاه.
 */
create or replace function circle_first_drivers(p_rider_user_id uuid, p_city_id uuid, p_service text)
returns table (driver_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select distinct d.id
    from circles c
    join circle_members m on m.circle_id = c.id and m.status = 'active'
    join drivers d on d.user_id = m.member_user_id and d.city_id = p_city_id
    join users u on u.id = d.user_id
    join driver_availability a on a.driver_id = d.id and a.is_available
   where c.owner_user_id = p_rider_user_id
     and c.city_id = p_city_id
     and m.member_user_id <> p_rider_user_id
     and d.verification_status = 'verified'
     and u.is_blocked = false
     and u.erased_at is null
     and exists (
       select 1 from driver_capabilities dc
        where dc.driver_id = d.id and dc.is_enabled and dc.service::text = p_service
     )
     and cardinality(driver_document_dispatch_block_reasons(d.id)) = 0
     and not exists (
       select 1 from network_relationships nr
        where nr.state = 'blocked'
          and ((nr.owner_user_id = p_rider_user_id and nr.counterpart_user_id = d.user_id)
            or (nr.owner_user_id = d.user_id and nr.counterpart_user_id = p_rider_user_id))
     )
$$;
revoke all on function circle_first_drivers(uuid, uuid, text) from public, anon, authenticated;
grant execute on function circle_first_drivers(uuid, uuid, text) to service_role;

/**
 * العدُّ الحيُّ للشاشة 06: كم دائرةً يملكُ الراكبُ، وكم سائقًا منها متاحٌ الآنَ لهذه الخدمة.
 * راكبٌ بلا دوائرَ يُجابُ بـ`circles = 0` فيُخفي العميلُ الخيار. الخدمةُ المجهولةُ صفر.
 */
create or replace function circle_first_availability(p_user_id uuid, p_service text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_city    uuid;
  v_circles integer;
  v_count   integer;
begin
  select r.city_id into v_city
    from riders r join users u on u.id = r.user_id
   where r.user_id = p_user_id and u.is_blocked = false and u.erased_at is null;
  if v_city is null then
    return jsonb_build_object('circles', 0, 'available', 0, 'windowSeconds', 20);
  end if;
  select count(*)::integer into v_circles from circles where owner_user_id = p_user_id;
  if v_circles = 0 or p_service not in ('transport', 'delivery') then
    return jsonb_build_object('circles', v_circles, 'available', 0, 'windowSeconds', 20);
  end if;
  select count(*)::integer into v_count from circle_first_drivers(p_user_id, v_city, p_service);
  return jsonb_build_object('circles', v_circles, 'available', v_count, 'windowSeconds', 20);
end;
$$;
revoke all on function circle_first_availability(uuid, text) from public, anon, authenticated;
grant execute on function circle_first_availability(uuid, text) to service_role;

/**
 * فتحُ الجولة 0 ذرّيًّا. الحجزُ في جملةٍ واحدة: طلبٌ يبحثُ لم تُفتَح له جولةٌ قطُّ
 * (`broadcast_round = 0`) ولا أولويّةَ سابقة. لا سائقَ دائرةٍ متاح؟ لا يُكتَبُ شيءٌ ويعودُ
 * `opened = false` فيمضي الطلبُ إلى السوقِ العامِّ فورًا بلا انتظار.
 * العروضُ تُكتَبُ بالجولة 0 وتنقضي مع نهايةِ النافذة، ومعها صفُّ الإشعارِ في المعاملةِ نفسِها
 * كما في `open_offer_round`.
 */
create or replace function open_circle_priority_round(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_order    orders%rowtype;
  v_rider    uuid;
  v_until    timestamptz := now() + interval '20 seconds';
  v_inserted integer;
begin
  select * into v_order
    from orders
   where id = p_order_id
     and status = 'searching'
     and broadcast_round = 0
     and circle_priority_until is null
     and assigned_driver_id is null
   for update;
  if not found then
    return jsonb_build_object('ok', true, 'opened', false, 'offers', 0);
  end if;

  select r.user_id into v_rider from riders r where r.id = v_order.rider_id;
  if v_rider is null then
    return jsonb_build_object('ok', true, 'opened', false, 'offers', 0);
  end if;

  with inserted as (
    insert into order_offers
      (city_id, order_id, driver_id, round, score, distance_km, status, expires_at)
    select v_order.city_id, p_order_id, f.driver_id, 0, null, null, 'pending', v_until
      from circle_first_drivers(v_rider, v_order.city_id, v_order.service::text) f
    on conflict (order_id, driver_id, round) do nothing
    returning id, driver_id
  ),
  outboxed as (
    insert into notification_outbox (city_id, kind, offer_id, order_id, driver_id)
    select v_order.city_id, 'offer', id, p_order_id, driver_id
      from inserted
  )
  select count(*)::integer into v_inserted from inserted;

  if v_inserted = 0 then
    return jsonb_build_object('ok', true, 'opened', false, 'offers', 0);
  end if;

  update orders
     set circle_priority_until = v_until,
         updated_at            = now()
   where id = p_order_id;

  return jsonb_build_object('ok', true, 'opened', true, 'offers', v_inserted,
                            'until', v_until);
end;
$$;
revoke all on function open_circle_priority_round(uuid) from public, anon, authenticated;
grant execute on function open_circle_priority_round(uuid) to service_role;

-- `open_offer_round` كما هيَ في `20260915010000` حرفيًّا، وفي حارسِ الحجزِ شرطٌ واحدٌ جديد:
-- لا جولةَ عامّةَ قبلَ نهايةِ أولويّةِ الدائرة. الشرطُ على صفِّ الطلبِ نفسِه فلا قراءةَ إضافيّة.
create or replace function open_offer_round(
  p_order_id   uuid,
  p_round      integer,
  p_expires_at timestamptz,
  p_entries    jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order    orders%rowtype;
  v_status   text;
  v_inserted integer;
  v_offer_ids jsonb;
  v_requested integer;
  v_eligible integer;
begin
  update orders
     set broadcast_round = p_round,
         updated_at      = now()
   where id              = p_order_id
     and status          = 'searching'
     and broadcast_round = p_round - 1
     and (circle_priority_until is null or circle_priority_until <= now())
  returning * into v_order;

  if not found then
    select status::text into v_status from orders where id = p_order_id;
    if v_status is null then
      return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
    end if;
    if v_status <> 'searching' then
      return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_SEARCHING',
                                'status', v_status);
    end if;
    return jsonb_build_object('ok', false, 'error', 'ROUND_ALREADY_OPENED',
                              'status', v_status);
  end if;

  with requested as (
    select (entry->>'driver_id')::uuid as driver_id,
           (entry->>'score')::numeric as score,
           (entry->>'distance_km')::numeric as distance_km
      from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) as entry
  ),
  eligible as (
    select r.*
      from requested r
     where cardinality(driver_document_dispatch_block_reasons(r.driver_id)) = 0
  ),
  inserted as (
    insert into order_offers
      (city_id, order_id, driver_id, round, score, distance_km, status, expires_at)
    select v_order.city_id, p_order_id, e.driver_id, p_round, e.score, e.distance_km,
           'pending', p_expires_at
      from eligible e
    on conflict (order_id, driver_id, round) do nothing
    returning id, driver_id
  ),
  outboxed as (
    insert into notification_outbox (city_id, kind, offer_id, order_id, driver_id)
    select v_order.city_id, 'offer', id, p_order_id, driver_id
      from inserted
  )
  select (select count(*)::integer from requested),
         (select count(*)::integer from eligible),
         (select count(*)::integer from inserted),
         (select coalesce(jsonb_agg(jsonb_build_object('offer_id', id, 'driver_id', driver_id)),
                          '[]'::jsonb)
            from inserted)
    into v_requested, v_eligible, v_inserted, v_offer_ids;

  return jsonb_build_object('ok', true, 'round', p_round,
                           'offers', v_inserted,
                           'offer_ids', v_offer_ids,
                           'blocked_by_documents', v_requested - v_eligible);
end;
$$;

comment on function open_offer_round(uuid, integer, timestamptz, jsonb) is
  'فتحُ دورةِ بثٍّ ذرّيٌّ (BUG-005 + BUG-004 + BUG-003)، ويُصفّي المحجوبَ بوثيقةٍ (F12-14 · ADR 0115)، **ولا يفتحُ جولةً عامّةً قبلَ نهايةِ أولويّةِ الدائرة** (WR-65 · ADR 0327).';

revoke all on function open_offer_round(uuid, integer, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function open_offer_round(uuid, integer, timestamptz, jsonb) to service_role;
