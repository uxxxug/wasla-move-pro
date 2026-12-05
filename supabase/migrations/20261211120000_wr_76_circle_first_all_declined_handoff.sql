-- migration-phase: expand
-- ============================================================================
-- الغرض: `WR-76` (ADR 0338 يعدّلُ ADR 0327) — الانتقالُ المبكّرُ من أولويّةِ الدائرةِ إلى السوقِ العامّ
-- عندَ **الرفضِ الصريحِ من جميعِ** سائقي الدائرةِ الذينَ وصلَهم عرضُ الجولة 0.
--
-- القرار (المالك، 2026-12-03): إذا رفضَ كلُّ سائقٍ مؤهَّلٍ رفضًا صريحًا فالانتقالُ فورَ تسجيلِ آخرِ رفض، بلا
-- انتظارِ اكتمالِ نافذةِ العشرينَ ثانية. وإن بقيَ سائقٌ واحدٌ بلا ردّ فالنافذةُ قائمةٌ حتّى نهايتِها، ولا يُعامَلُ
-- الصمتُ رفضًا صريحًا.
--
-- الآليّة: دالّةٌ واحدةٌ `release_circle_priority_if_all_declined(order)` يناديها منفذُ الرفضِ **بعدَ** ثباتِ
-- الرفضِ في معاملتِه، وحينَ يكونُ العرضُ المرفوضُ من الجولة 0 وحدَها. تقفلُ صفَّ الطلبِ (`for update`) ثمّ تحكم:
--   - الطلبُ `searching` بلا سائقٍ مُسنَد، و`circle_priority_until` ما زالَ في المستقبل؛
--   - وللطلبِ عروضُ جولة 0، و**كلُّها** `rejected` (أيُّ `pending` أو `accepted` أو `expired` أو غيرِها ⇒ لا تغيير).
-- عندئذٍ وحدَه تُضبَطُ `circle_priority_until = now()`، فيرى `open_offer_round` والعاملُ الدوريُّ أنَّ الأولويّةَ مضت.
--
-- لماذا بعدَ الرفضِ لا معه: قفلُ الطلبِ بعدَ قفلِ صفِّ العرضِ في معاملةٍ واحدةٍ يعاكسُ ترتيبَ `claim_ride`
-- (الطلبُ ثمّ العروض)، فيفتحُ بابَ جمود. ونداءٌ تالٍ بعدَ الالتزامِ يقفلُ الطلبَ وحدَه. وتزامنُ آخرِ رفضين آمن:
-- كلٌّ ينادي بعدَ التزامِ رفضِه، فالأخيرُ منهما يرى الرفضينِ معًا؛ والدالّةُ متساويةُ الأثر (الشرطُ يسقطُ بعدَ أوّلِ تحرير).
--
-- لا جدولَ ولا عمودَ جديد، ولا مساسَ بـ`open_circle_priority_round` ولا بـ`open_offer_round` ولا بـ`claim_ride`.
-- طلبٌ بلا الخيار (`circle_priority_until is null`) لا يتغيّرُ له شيء، ورفضُ عرضِ جولةٍ ≥ 1 لا ينادي الدالّة.
--
-- التراجع: `drop function release_circle_priority_if_all_declined(uuid)` — بلا فقدِ بيانات؛ النسخةُ السابقةُ من
--   البوّابةِ لا تناديها، فتعودُ النافذةُ إلى عشرينَ ثانيةً كاملةً كما كانت.
-- الحالة: منفّذ فعلياً — 2026-12-03.
-- ينتمي إلى: supabase/migrations
-- ============================================================================

create or replace function release_circle_priority_if_all_declined(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_until    timestamptz;
  v_total    integer;
  v_rejected integer;
begin
  select o.circle_priority_until into v_until
    from orders o
   where o.id = p_order_id
     and o.status = 'searching'
     and o.assigned_driver_id is null
     and o.circle_priority_until > now()
   for update;
  if not found then
    return jsonb_build_object('ok', true, 'released', false);
  end if;

  select count(*)::integer,
         count(*) filter (where f.status = 'rejected')::integer
    into v_total, v_rejected
    from order_offers f
   where f.order_id = p_order_id
     and f.round = 0;

  -- الصمتُ ليسَ رفضًا: عرضٌ واحدٌ غيرُ مرفوضٍ صراحةً يُبقي النافذة.
  if v_total = 0 or v_rejected <> v_total then
    return jsonb_build_object('ok', true, 'released', false);
  end if;

  update orders
     set circle_priority_until = now(),
         updated_at            = now()
   where id = p_order_id;

  return jsonb_build_object('ok', true, 'released', true);
end;
$$;
revoke all on function release_circle_priority_if_all_declined(uuid) from public, anon, authenticated;
grant execute on function release_circle_priority_if_all_declined(uuid) to service_role;
