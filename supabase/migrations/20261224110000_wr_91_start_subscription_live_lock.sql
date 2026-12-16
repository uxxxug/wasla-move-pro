-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-91 (تتمّة) — بدءُ الاشتراكِ المتزامنُ لمزوّدٍ واحدٍ في فئةٍ واحدة لا ينتهي بجمود (`40P01`).
--
-- ## العيبُ الذي تُغلِقُه
--   `start_provider_subscription` (20261224100000) يعتمدُ على القيدِ الاستبعاديّ
--   `provider_subscriptions_one_live` وحدَه ليُعيدَ `ALREADY_SUBSCRIBED`. وفحصُ القيدِ الاستبعاديّ
--   يقعُ **بعدَ** إدراجِ الصفّ: معاملتانِ تُدرجانِ معًا ترى كلٌّ منهما صفَّ الأخرى قيدَ التنفيذ فتنتظرُها،
--   فيكسرُ PostgreSQL الحلقةَ بـ`deadlock detected` (`40P01`) — وليسَ `exclusion_violation` الذي تلتقطُه
--   الدالّة. فيصلُ إلى المستدعي خطأٌ خامٌ بدلَ النتيجةِ المعلنة. ظهرَ في CI على main (التشغيل 49749142961،
--   `tests/integration/provider-subscriptions-db.test.ts`)، وأُعيدَ إنتاجُه محليًّا: 200 جولةٍ من 8 متسابقين
--   ⇒ 10 جمودٍ على PostgreSQL 17.12 و174 على 18.7.
--
-- ## التغيير
--   (١) `provider_subscription_live_lock_key(city, provider_ref, provider_type)`: مفتاحُ قفلٍ استشاريٍّ
--       ثابتٌ من المفتاحِ الطبيعيِّ للقيدِ الاستبعاديّ نفسِه (`hashtextextended`، كعادةِ المستودع في WR-69/WR-72).
--   (٢) `start_provider_subscription` تُعادُ حرفًا من 20261224100000 مع فرقَين فقط: تأخذُ
--       `pg_advisory_xact_lock(provider_subscription_live_lock_key(...))` قبلَ الإدراج، ثمّ تُعيدُ قراءةَ
--       مفتاحِ الإدمبوتنسيّة بعدَ القفل (متسابقٌ بالمفتاحِ نفسِه التزمَ أثناءَ الانتظار ⇒ ردٌّ إدمبوتنتيٌّ لا
--       `ALREADY_SUBSCRIBED`). فالمُدرِجونَ المتنافسونَ على المفتاحِ نفسِه يتسلسلون، ولا يرى أحدُهم صفًّا
--       حيًّا قيدَ التنفيذ؛ والقيدُ الاستبعاديُّ يبقى الحارسَ الأخير.
--   لا تغييرَ في الجداولِ ولا في البياناتِ ولا في الصلاحيّات (الدالّتانِ مسحوبتانِ من public/anon/authenticated).
--
-- ## التراجع (لا فقدَ بيانات)
--   إعادةُ تعريفِ `start_provider_subscription` من 20261224100000، ثمّ
--   `drop function provider_subscription_live_lock_key(uuid, text, text)`.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-16.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `start_provider_subscription` فقط.
-- ============================================================================

create or replace function provider_subscription_live_lock_key(
  p_city_id uuid, p_provider_ref text, p_provider_type text
) returns bigint
language sql
immutable
strict
set search_path = public, pg_temp
as $fn$
  select hashtextextended(
    'provider_subscription_live:' || p_city_id::text || ':' || p_provider_type || ':' || btrim(p_provider_ref),
    0);
$fn$;
revoke all on function provider_subscription_live_lock_key(uuid, text, text)
  from public, anon, authenticated;
comment on function provider_subscription_live_lock_key(uuid, text, text) is
  'WR-91: مفتاحُ القفلِ الاستشاريِّ لبدءِ اشتراكٍ حيٍّ واحدٍ لكلِّ (مدينة، مزوّد، فئة).';

create or replace function start_provider_subscription(
  p_city_id uuid, p_provider_ref text, p_plan_id uuid, p_idempotency_key text, p_now timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_plan     provider_subscription_plans;
  v_sub      provider_subscriptions;
  v_status   text;
  v_terms    jsonb;
begin
  if p_city_id is null or p_provider_ref is null or length(btrim(p_provider_ref)) not between 1 and 200
     or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 200
     or p_now is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_sub from provider_subscriptions where idempotency_key = p_idempotency_key;
  if found then
    if v_sub.city_id = p_city_id and v_sub.provider_ref = btrim(p_provider_ref)
       and v_sub.plan_id = p_plan_id then
      return jsonb_build_object('ok', true, 'created', false,
                                'subscription', provider_subscription_json(v_sub));
    end if;
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end if;
  -- `for share`: لا يُعطَّلُ ولا يُسحَبُ اعتمادُ الخطّةِ بينَ الفحصِ والإدراج.
  select * into v_plan from provider_subscription_plans
   where id = p_plan_id and city_id = p_city_id for share;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_FOUND');
  end if;
  if not v_plan.is_active or v_plan.status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'PLAN_NOT_AVAILABLE');
  end if;
  -- تسلسلُ المُدرِجينَ على المفتاحِ الطبيعيِّ للقيدِ الاستبعاديّ: لا ينتظرُ إدراجٌ إدراجًا قيدَ التنفيذ،
  -- فلا جمود (`40P01`)؛ ويُحرَّرُ القفلُ بانتهاءِ المعاملة.
  perform pg_advisory_xact_lock(
    provider_subscription_live_lock_key(p_city_id, p_provider_ref, v_plan.provider_type));
  -- بعدَ القفل: متسابقٌ بالمفتاحِ نفسِه ربّما التزمَ أثناءَ الانتظار.
  select * into v_sub from provider_subscriptions where idempotency_key = p_idempotency_key;
  if found then
    if v_sub.city_id = p_city_id and v_sub.provider_ref = btrim(p_provider_ref)
       and v_sub.plan_id = p_plan_id then
      return jsonb_build_object('ok', true, 'created', false,
                                'subscription', provider_subscription_json(v_sub));
    end if;
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end if;
  v_terms := jsonb_build_object(
    'plan_code', v_plan.code, 'billing_interval', v_plan.billing_interval,
    'billing_interval_count', v_plan.billing_interval_count,
    'price_minor', v_plan.price_minor, 'currency', v_plan.currency,
    'trial_days', v_plan.trial_days, 'grace_hours', v_plan.grace_hours,
    'max_payment_retries', v_plan.max_payment_retries,
    'retry_interval_hours', v_plan.retry_interval_hours,
    'entitlements', v_plan.entitlements, 'usage_limits', v_plan.usage_limits,
    'approval_ref', v_plan.approval_ref);
  v_status := case when v_plan.trial_days > 0 then 'trialing' else 'pending_payment' end;
  begin
    insert into provider_subscriptions
      (city_id, provider_ref, provider_type, plan_id, status, terms, trial_ends_at,
       current_period_start, current_period_end, idempotency_key)
    values (p_city_id, btrim(p_provider_ref), v_plan.provider_type, v_plan.id, v_status, v_terms,
            case when v_status = 'trialing' then p_now + make_interval(days => v_plan.trial_days) end,
            case when v_status = 'trialing' then p_now end,
            case when v_status = 'trialing' then p_now + make_interval(days => v_plan.trial_days) end,
            p_idempotency_key)
    returning * into v_sub;
  exception
    when exclusion_violation then
      return jsonb_build_object('ok', false, 'error', 'ALREADY_SUBSCRIBED');
    when unique_violation then
      select * into v_sub from provider_subscriptions where idempotency_key = p_idempotency_key;
      if v_sub.city_id = p_city_id and v_sub.provider_ref = btrim(p_provider_ref)
         and v_sub.plan_id = p_plan_id then
        return jsonb_build_object('ok', true, 'created', false,
                                  'subscription', provider_subscription_json(v_sub));
      end if;
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end;
  perform provider_subscription_log(v_sub.city_id, v_sub.id, v_plan.id, 'subscription_started',
    null, v_status, v_sub.provider_ref, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'created', true,
                            'subscription', provider_subscription_json(v_sub));
end;
$fn$;
revoke all on function start_provider_subscription(uuid, text, uuid, text, timestamptz)
  from public, anon, authenticated;
