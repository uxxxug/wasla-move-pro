-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-97 (تتمّة) — قراءةُ العرضِ لا تعرضُ طلبًا انقضت مهلتُه وقتًا مشغولًا.
--
-- ## العيبُ الذي تُغلِقُه
--   WR-97 جعلَ الطلبَ المعلَّقَ الميّت (`requested` ومهلتُه `hold_expires_at` مضت) لا يحجبُ حجزًا
--   جديدًا: مُشغِّلُ `BEFORE` و`move_sync_resource_claims` يختمانِه `expired` قبلَ فحصِ القيد.
--   لكنّ `move_find_offering` (20261220120000) ظلَّ يحسبُ قائمةَ `busy` من كلِّ `requested`/`confirmed`
--   ومن كلِّ إشغالِ مورد، فيرى العميلُ الوقتَ مشغولًا حتّى يمرَّ الكانس، مع أنّ حجزَه سيُقبَل.
--   القراءةُ والكتابةُ تختلفانِ في الحكم؛ ومصدرُه الواحدُ `move_booking_hold_lapsed(bookings)`.
--
-- ## التغيير
--   إعادةُ تعريفِ `move_find_offering` حرفًا من 20261220120000 مع شرطَين فقط:
--   `not move_booking_hold_lapsed(b)` على حجوزِ العرض، و`not move_booking_hold_lapsed(cb)` على
--   إشغالاتِ الموارد (بربطِ الإشغالِ بحجزِه). لا تغييرَ في المخطَّطِ ولا في البيانات ولا في الصلاحيّات.
--
-- ## التراجع (لا فقدَ بيانات)
--   إعادةُ تعريفِ `move_find_offering` من 20261220120000.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-14.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `GET /v1/move/offerings/:offeringId` (packages/infrastructure/catalog/postgres-move-market-store.ts).
-- ============================================================================

create or replace function move_find_offering(p_user_id uuid, p_offering_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_user     users;
  v_offering service_offerings;
  v_mine     boolean;
begin
  v_user := move_actor(p_user_id);
  if v_user.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_NOT_FOUND');
  end if;
  select * into v_offering from service_offerings
   where id = p_offering_id and city_id = v_user.city_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  -- مراجعةُ PR #61: عرضٌ بلا مزوّدٍ مربوطٍ لا يُرى عبرَ الشبكة (لا أحدَ يقبلُ حجزَه).
  if not exists (select 1 from move_offering_providers p where p.offering_id = v_offering.id) then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  v_mine := exists (select 1 from move_offering_providers p
                     where p.offering_id = v_offering.id and p.user_id = v_user.id);
  if v_offering.status <> 'published' and not v_mine then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  return jsonb_build_object(
    'ok', true,
    'offering', move_offering_view(v_offering) || jsonb_build_object('mine', v_mine),
    'availability', coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', w.starts_at, 'ends_at', w.ends_at)
                       order by w.starts_at)
        from (select * from booking_availability_windows w
               where w.city_id = v_offering.city_id and w.resource_ref = v_offering.resource_ref
                 and w.ends_at > now()
               order by w.starts_at limit 100) w), '[]'::jsonb),
    -- WR-96: المشغولُ = حجوزُ العرضِ نفسِه ∪ إشغالاتُ مواردِه الحقيقيّةِ من أيِّ عرضٍ آخر
    -- (بفترةِ التجهيز). بلا كشفِ أيِّ عرضٍ أشغلَها.
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', x.starts_at, 'ends_at', x.ends_at)
                       order by x.starts_at, x.ends_at)
        from (select distinct u.starts_at, u.ends_at from (
                select b.starts_at, b.ends_at from bookings b
                 where b.city_id = v_offering.city_id and b.resource_ref = v_offering.resource_ref
                   and b.status in ('requested', 'confirmed') and b.ends_at > now()
                   -- WR-97 (تتمّة): طلبٌ انقضت مهلتُه لا يحجبُ الوقتَ ولو لم يمرَّ الكانسُ بعد.
                   and not move_booking_hold_lapsed(b)
                union all
                select lower(c.claim_range), upper(c.claim_range)
                  from move_offering_resources l
                  join move_resource_claims c on c.resource_id = l.resource_id
                  join bookings cb on cb.id = c.booking_id
                 where l.offering_id = v_offering.id and upper(c.claim_range) > now()
                   -- وإشغالُ موردٍ لطلبٍ ميّتٍ من عرضٍ آخرَ كذلك (الحجزُ الجديدُ يختمُه، فلا يُعرَضُ مشغولًا).
                   and not move_booking_hold_lapsed(cb)
              ) u order by u.starts_at limit 100) x), '[]'::jsonb)
  );
end;
$fn$;
revoke all on function move_find_offering(uuid, uuid) from public, anon, authenticated;
