-- migration-phase: expand
-- ============================================================================
-- الغرض: دوالُّ منظومةِ الإحالاتِ الذرّيّة — كلُّ عمليةٍ حرجةٍ (القاعدة 0.5):
--   التحقّقُ من الكود، تسجيلُ الزيارات، تثبيتُ الإسنادِ First-Touch عندَ التسجيل،
--   عدُّ الطلباتِ المكتملةِ بإثباتٍ لكلِّ طلبٍ (Idempotent)، عمولاتُ أولِ اشتراكٍ
--   وتجديدِهِ، وإنشاءُ مسوّقٍ (سائقٍ شريكٍ أو مستقلٍّ)، وتصحيحُ الإسنادِ للإدارةِ
--   مع سجلِّ تدقيق.
-- الحالة: منفَّذ فعلياً — 2026-11-10.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/referral/referral-store.ts` ·
--   خطّافاتُ التسجيلِ واكتمالِ الطلبِ ودفعِ الاشتراكِ في طبقةِ التطبيق.
-- ملاحظات مستقبلية: كلُّ قيمةٍ تجاريّةٍ (نصابٌ، نسبةٌ، مبلغٌ) تُقرأُ من
--   `platform_settings` لحظةَ التنفيذ — لا قيمةَ في الشيفرة (القاعدة 0.3).
--
-- ## التراجع (آمن)
--   drop function إن وجدت بالتواقيعِ نفسِها (كلُّها جديدةٌ لا تُستبدلُ قائمةً):
--     drop function if exists referral_setting(uuid, text, numeric);
--     drop function if exists referral_generate_code();
--     drop function if exists referral_resolve_code(text);
--     drop function if exists referral_record_visit(text, referral_channel, text, text, bigint, text);
--     drop function if exists referral_record_start(bigint, text, referral_channel, text);
--     drop function if exists referral_bind_user(bigint, uuid, text, referral_channel, uuid, text);
--     drop function if exists referral_record_completed_order(uuid);
--     drop function if exists referral_record_subscription_payment(uuid, uuid, uuid, numeric, text);
--     drop function if exists referral_ensure_driver_marketer(uuid);
--     drop function if exists referral_register_independent_marketer(bigint, uuid, text, text, text, text);
--     drop function if exists referral_reassign_attribution(uuid, uuid, text, text);
--     drop function if exists referral_decide_commission(uuid, text, text, text);
--     drop function if exists referral_marketer_summary(uuid);
--     drop function if exists referral_marketer_referrals(uuid, text, integer, integer);
-- ============================================================================

-- ----------------------------------------------------------------------------
-- قراءةُ إعدادٍ رقميٍّ من platform_settings لكلِّ مدينة، بقيمةٍ افتراضيّةٍ عندَ
-- غيابه. كلُّ العتباتِ والنسبِ تمرُّ من هنا.
-- ----------------------------------------------------------------------------
create or replace function referral_setting(
  p_city_id uuid,
  p_key text,
  p_default numeric
)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select (s.value #>> '{}')::numeric
       from platform_settings s
      where s.city_id = p_city_id and s.key = p_key
      limit 1),
    p_default
  );
$$;

-- ----------------------------------------------------------------------------
-- توليدُ كودٍ فريدٍ [A-Z0-9] بطولِ ٦: محارفٌ بلا التباسٍ (بلا 0/O و1/I) —
-- يصلحُ لقيودِ start_param ويُنسخُ بلا خطأٍ بالعين.
-- ----------------------------------------------------------------------------
create or replace function referral_generate_code()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
  v_tries integer := 0;
begin
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, floor(random() * length(v_alphabet))::int + 1, 1);
    end loop;
    exit when not exists (select 1 from referral_codes where code = v_code);
    v_tries := v_tries + 1;
    if v_tries > 20 then
      raise exception 'REFERRAL_CODE_EXHAUSTED';
    end if;
  end loop;
  return v_code;
end;
$$;

-- ----------------------------------------------------------------------------
-- التحقّقُ من كودِ إحالةٍ: يُعيدُ المسوّقَ وحالتَهُ — تستعملهُ صفحةُ الهبوطِ قبلَ
-- أن تعرضَ أيَّ شيءٍ، فلا يُخدَمُ كودٌ معطَّلٌ أو مسوّقٌ موقوفٌ.
-- ----------------------------------------------------------------------------
create or replace function referral_resolve_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  select c.code, c.city_id, m.id as marketer_id, m.kind, m.full_name, m.status
    into v_row
    from referral_codes c
    join referral_marketers m on m.id = c.marketer_id
   where upper(btrim(p_code)) = c.code
     and c.status = 'active'
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CODE_NOT_FOUND');
  end if;
  if v_row.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_SUSPENDED');
  end if;
  return jsonb_build_object(
    'ok', true,
    'code', v_row.code,
    'city_id', v_row.city_id,
    'marketer_id', v_row.marketer_id,
    'kind', v_row.kind,
    'display_name', v_row.full_name
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- تسجيلُ زيارةٍ تحليليّةٍ: لا تُنشئُ إحالةً ولا مكافأةً — عدُّ النقراتِ والزياراتِ
-- الفريدةِ فقط، ويُقرأُ منها مؤشّرُ «زياراتٌ دونَ تسجيل».
-- ----------------------------------------------------------------------------
create or replace function referral_record_visit(
  p_code text,
  p_channel referral_channel,
  p_target text,
  p_visitor_hash text,
  p_telegram_id bigint,
  p_campaign_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_resolved jsonb := referral_resolve_code(p_code);
begin
  if not (v_resolved ->> 'ok')::boolean then
    return v_resolved;
  end if;
  if p_target is not null and p_target not in ('driver', 'customer') then
    return jsonb_build_object('ok', false, 'error', 'TARGET_INVALID');
  end if;
  insert into referral_visits (city_id, code, channel, target, visitor_hash, telegram_id, campaign_key)
  values (
    (v_resolved ->> 'city_id')::uuid,
    v_resolved ->> 'code',
    p_channel,
    p_target,
    p_visitor_hash,
    p_telegram_id,
    nullif(btrim(coalesce(p_campaign_key, '')), '')
  );
  return jsonb_build_object('ok', true, 'code', v_resolved ->> 'code');
end;
$$;

-- ----------------------------------------------------------------------------
-- تسجيلُ بدءٍ من رابطٍ عميقٍ (حمولةُ /start في البوتِ أو startapp للميني‌آب):
--    زيارةٌ تحملُ هويّةَ تيليجرامِ — هيَ التي يُبحثُ عنها عندَ التسجيلِ لتثبيتِ
--    الإسناد. تكرارُ فتحِ الرابطِ لا يكرِّرُ الصفَّ مرّتينِ في اليومِ الواحدِ.
-- ----------------------------------------------------------------------------
create or replace function referral_record_start(
  p_telegram_id bigint,
  p_code text,
  p_channel referral_channel,
  p_campaign_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_resolved jsonb := referral_resolve_code(p_code);
  v_code text;
begin
  if not (v_resolved ->> 'ok')::boolean then
    return v_resolved;
  end if;
  v_code := v_resolved ->> 'code';
  if exists (
    select 1 from referral_visits
     where telegram_id = p_telegram_id
       and code = v_code
       and channel = p_channel
       and created_at > now() - interval '24 hours'
  ) then
    return jsonb_build_object('ok', true, 'deduplicated', true, 'code', v_code);
  end if;
  insert into referral_visits (city_id, code, channel, target, visitor_hash, telegram_id, campaign_key)
  values (
    (v_resolved ->> 'city_id')::uuid,
    v_code,
    p_channel,
    case p_channel when 'bot_driver' then 'driver' when 'bot_rider' then 'customer' else null end,
    null,
    p_telegram_id,
    nullif(btrim(coalesce(p_campaign_key, '')), '')
  );
  return jsonb_build_object('ok', true, 'code', v_code);
end;
$$;

-- ----------------------------------------------------------------------------
-- تثبيتُ الإسنادِ عندَ التسجيلِ — First-Touch:
--   ١. لا إسنادَ لمن له إسنادٌ قائمٌ (إعادةُ فتحِ روابطَ لا تبدِّلُ المسوّقَ).
--   ٢. الإحالةُ الأولى الصالحةُ قبلَ التسجيلِ تُثبَّتُ ضمنَ نافذةِ الإسنادِ
--      (referral_attribution_window_days لكلِّ مدينة).
--   ٣. لا إحالةَ ذاتيّةً: مسوّقٌ يفتحُ رابطَ نفسِهِ لا يُسندُ إلى نفسِهِ.
--   ٤. الذرّيّةُ: قيدُ التفرّدِ على user_id يحسمُ سباقَ تسجيلَينِ متزامنَين.
-- ----------------------------------------------------------------------------
create or replace function referral_bind_user(
  p_telegram_id bigint,
  p_user_id uuid,
  p_kind text,
  p_source referral_channel,
  p_campaign_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user users%rowtype;
  v_visit record;
  v_marketer referral_marketers%rowtype;
  v_window_days integer;
  v_required integer;
begin
  if p_kind not in ('driver', 'customer') then
    return jsonb_build_object('ok', false, 'error', 'KIND_INVALID');
  end if;

  select * into v_user from users where id = p_user_id and telegram_id = p_telegram_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'USER_NOT_FOUND');
  end if;

  -- لا إسنادَ ثانياً لمستخدمٍ له إسنادٌ فعّالٌ أو مُعادُ إسنادِهِ (First-Touch محفوظ).
  if exists (
    select 1 from referral_attributions
     where user_id = p_user_id and status <> 'removed'
  ) then
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'ALREADY_ATTRIBUTED');
  end if;

  -- أولُ زيارةٍ صالحةٍ (بوتٌ أو ميني‌آبٌ مباشر) ضمنَ نافذةِ الإسنادِ، الأقدمُ أولاً.
  select v.code, v.city_id, v.channel, v.created_at, v.campaign_key
    into v_visit
    from referral_visits v
    join referral_codes c on c.code = v.code and c.status = 'active'
    join referral_marketers m on m.id = c.marketer_id and m.status = 'active'
   where v.telegram_id = p_telegram_id
     and v.channel in ('bot_driver', 'bot_rider', 'miniapp_direct')
     and m.telegram_id <> p_telegram_id  -- لا إحالةَ ذاتيّةً
     and v.created_at > now() - make_interval(
         days => referral_setting(c.city_id, 'referral_attribution_window_days', 30)::int
       )
   order by v.created_at asc
   limit 1;

  if not found then
    if exists (
      select 1
        from referral_visits v
        join referral_codes c on c.code = v.code and c.status = 'active'
        join referral_marketers m on m.id = c.marketer_id and m.status = 'active'
       where v.telegram_id = p_telegram_id
         and v.channel in ('bot_driver', 'bot_rider', 'miniapp_direct')
         and m.telegram_id = p_telegram_id
         and v.created_at > now() - make_interval(
             days => referral_setting(c.city_id, 'referral_attribution_window_days', 30)::int
           )
    ) then
      return jsonb_build_object('ok', true, 'bound', false, 'reason', 'SELF_REFERRAL');
    end if;
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'NO_PENDING_REFERRAL');
  end if;

  select * into v_marketer
    from referral_marketers m
     join referral_codes c on c.code = v_visit.code and c.status = 'active'
    where m.id = c.marketer_id and m.status = 'active'
    limit 1;
  if not found then
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'CODE_NO_LONGER_VALID');
  end if;

  v_required := case p_kind
    when 'driver' then referral_setting(v_visit.city_id, 'referral_driver_required_orders', 5)::int
    else referral_setting(v_visit.city_id, 'referral_customer_required_orders', 3)::int
  end;

  insert into referral_attributions (city_id, user_id, marketer_id, code, kind, source, campaign_key)
  values (v_visit.city_id, p_user_id, v_marketer.id, v_visit.code, p_kind, p_source,
          nullif(btrim(coalesce(p_campaign_key, '')), ''));
  insert into referral_progress (city_id, attribution_id, required_orders)
  values (v_visit.city_id, (select id from referral_attributions where user_id = p_user_id), v_required);

  return jsonb_build_object(
    'ok', true, 'bound', true,
    'marketer_id', v_marketer.id,
    'code', v_visit.code,
    'kind', p_kind
  );
exception
  -- سباقُ تسجيلَينِ متزامنَينِ: الفائزُ يُثبِّتُ والثاني يُهملُ بأمانٍ.
  when unique_violation then
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'ALREADY_ATTRIBUTED');
end;
$$;

-- ----------------------------------------------------------------------------
-- مساعدٌ داخليٌّ: احتسابُ طلبٍ مكتملٍ لمستخدمٍ مُحالٍ في جانبٍ واحد. يُنادى من
-- `referral_record_completed_order` مرتينِ (العميلُ ثمَّ السائقُ) داخلَ معاملتِها،
-- فبقاؤهُ دالةً مستقلّةً ذرّيّاً في الجانبِ الواحدِ يكفي.
-- ----------------------------------------------------------------------------
create or replace function referral_count_order_for_user(
  p_order_id uuid,
  p_user_id uuid,
  p_kind text,
  p_side text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attr referral_attributions%rowtype;
  v_prog referral_progress%rowtype;
  v_reward numeric;
  v_ledger_id uuid;
  v_marketer referral_marketers%rowtype;
  v_hold_months integer;
begin
  select * into v_attr
    from referral_attributions
   where user_id = p_user_id and kind = p_kind and status = 'active'
   limit 1;
  if not found then
    return jsonb_build_object('side', p_side, 'counted', false, 'reason', 'NOT_ATTRIBUTED');
  end if;

  -- إثباتُ الطلبِ: قيدُ التفرّدِ على order_id يحسمُ التكرارَ والتزامنَ كليّاً.
  begin
    insert into referral_order_events (city_id, attribution_id, order_id, side)
    values (v_attr.city_id, v_attr.id, p_order_id, p_side);
  exception when unique_violation then
    return jsonb_build_object('side', p_side, 'counted', false, 'reason', 'ALREADY_COUNTED');
  end;

  select * into v_prog from referral_progress where attribution_id = v_attr.id for update;
  if v_prog.qualified_at is not null then
    return jsonb_build_object('side', p_side, 'counted', true, 'already_qualified', true);
  end if;

  update referral_progress
     set completed_orders = least(completed_orders + 1, required_orders)
   where id = v_prog.id
   returning * into v_prog;

  if v_prog.completed_orders < v_prog.required_orders then
    return jsonb_build_object(
      'side', p_side, 'counted', true,
      'completed', v_prog.completed_orders, 'required', v_prog.required_orders
    );
  end if;

  update referral_progress
     set qualified_at = now()
   where id = v_prog.id and qualified_at is null;

  -- استحقاقُ التأهُّلِ: مبلغٌ منَ الإعداداتِ (0 = معطَّلٌ فلا صفَّ في الدفتر).
  v_reward := referral_setting(
    v_attr.city_id,
    case p_kind when 'driver' then 'referral_driver_qualification_reward' else 'referral_customer_qualification_reward' end,
    10
  );
  if v_reward > 0 then
    select * into v_marketer from referral_marketers where id = v_attr.marketer_id;
    v_hold_months := case v_marketer.kind
      when 'driver' then referral_setting(v_attr.city_id, 'referral_payout_hold_months_driver', 6)::int
      else referral_setting(v_attr.city_id, 'referral_payout_hold_months_independent', 4)::int
    end;
    begin
      insert into commission_ledger (city_id, marketer_id, attribution_id, kind, reason, amount, eligible_at, order_id)
      values (
        v_attr.city_id, v_attr.marketer_id, v_attr.id,
        case p_kind when 'driver' then 'driver_qualification'::commission_kind else 'customer_qualification'::commission_kind end,
        case p_kind when 'driver' then 'تأهُّل سائق مُحال: اكتمال النصاب' else 'تأهُّل عميل مُحال: اكتمال النصاب' end,
        v_reward,
        now() + make_interval(months => greatest(v_hold_months, 0)),
        p_order_id
      )
      returning id into v_ledger_id;
    exception when unique_violation then
      v_ledger_id := null; -- استحقاقٌ موجودٌ مسبقاً: التأهُّلُ خُتمَ والتكرارُ ممنوع.
    end;
    return jsonb_build_object(
      'side', p_side, 'counted', true, 'qualified', true,
      'completed', v_prog.completed_orders, 'required', v_prog.required_orders,
      'ledger_id', v_ledger_id
    );
  end if;

  return jsonb_build_object(
    'side', p_side, 'counted', true, 'qualified', true,
    'completed', v_prog.completed_orders, 'required', v_prog.required_orders,
    'reward_disabled', true
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- احتسابُ طلبٍ مكتملٍ — إثباتٌ واحدٌ لكلِّ طلبٍ لكلِّ جانبٍ (Idempotent):
--   طلبٌ في الحالةِ النهائيّةِ `completed` فقط (المصدرُ الموثوقُ هو حالةُ الطلبِ
--   في الخادم). العميلُ المُحالُ يُحتسبُ لراكبِ الطلب، والسائقُ المُحالُ لمنفِّذِه،
--   والطلبُ الواحدُ لا يُعدُّ مرتينِ لجانبٍ واحدٍ مهما تكرّرَ الحدثُ أو تزامن.
--   عندَ بلوغِ النصابِ: ختمُ التأهُّلِ مرةً واحدةً وإنشاءُ استحقاقٍ في الدفترِ
--   إذا كانَ مبلغُ المكافأةِ مفعّلاً في الإعداداتِ (> 0).
-- ----------------------------------------------------------------------------
create or replace function referral_record_completed_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_rider_user_id uuid;
  v_driver_user_id uuid;
  v_results jsonb := jsonb_build_array();

begin
  select * into v_order from orders where id = p_order_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  end if;
  -- الحالةُ النهائيّةُ الموثوقةُ وحدَها: المكتملُ فعلاً. الملغى والفاشلُ لا يُحتسبان.
  if v_order.status <> 'completed' then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_COMPLETED');
  end if;

  select u.id into v_rider_user_id
    from riders r join users u on u.id = r.user_id
   where r.id = v_order.rider_id;
  if v_order.assigned_driver_id is not null then
    select u.id into v_driver_user_id
      from drivers d join users u on u.id = d.user_id
     where d.id = v_order.assigned_driver_id;
  end if;

  if v_rider_user_id is not null then
    v_results := v_results || referral_count_order_for_user(p_order_id, v_rider_user_id, 'customer', 'customer');
  end if;
  if v_driver_user_id is not null then
    v_results := v_results || referral_count_order_for_user(p_order_id, v_driver_user_id, 'driver', 'driver');
  end if;

  return jsonb_build_object('ok', true, 'results', v_results);
end;
$$;

-- ----------------------------------------------------------------------------
-- عمولةُ دفعةِ اشتراكٍ ناجحةٍ لسائقٍ مُحالٍ — إثباتٌ واحدٌ لكلِّ فاتورة:
--   أولُ دفعةٍ = first_subscription بنسبةِ الإعدادِ، وما بعدها = renewal بنسبةِ
--   الإعدادِ حتى عدَدِ التجديداتِ المسموحِ. كوبونٌ أو حالةُ اشتراكٍ سابقةٌ لا
--   يغيّرانِ الإسنادَ المثبَّتَ.
-- ----------------------------------------------------------------------------
create or replace function referral_record_subscription_payment(
  p_driver_id uuid,
  p_subscription_id uuid,
  p_invoice_id uuid,
  p_amount numeric,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_driver drivers%rowtype;
  v_user users%rowtype;
  v_attr referral_attributions%rowtype;
  v_is_first boolean;
  v_percent numeric;
  v_amount numeric;
  v_renewals_done integer;
  v_max_renewals integer;
begin
  select * into v_driver from drivers where id = p_driver_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'DRIVER_NOT_FOUND');
  end if;
  select * into v_user from users where id = v_driver.user_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'USER_NOT_FOUND');
  end if;

  select * into v_attr
    from referral_attributions
   where user_id = v_user.id and kind = 'driver' and status = 'active'
   limit 1;
  if not found then
    return jsonb_build_object('ok', true, 'recorded', false, 'reason', 'NOT_ATTRIBUTED');
  end if;

  -- إثباتُ الفاتورةِ: تكرارُ الويبهوكِ أو تزامنُهُ لا يُنشئُ عمولةً ثانيةً.
  if p_invoice_id is not null and exists (
    select 1 from referral_subscription_events
     where attribution_id = v_attr.id and invoice_id = p_invoice_id
  ) then
    return jsonb_build_object('ok', true, 'recorded', false, 'reason', 'ALREADY_RECORDED');
  end if;

  select not exists (
    select 1 from referral_subscription_events
     where attribution_id = v_attr.id
  ) into v_is_first;

  if v_is_first then
    v_percent := referral_setting(v_attr.city_id, 'referral_first_subscription_percent', 20);
  else
    v_max_renewals := referral_setting(v_attr.city_id, 'referral_renewal_commission_count', 2)::int;
    select count(*) into v_renewals_done
      from commission_ledger
     where attribution_id = v_attr.id and kind = 'renewal' and status <> 'rejected';
    if v_renewals_done >= v_max_renewals then
      insert into referral_subscription_events (
        city_id, attribution_id, driver_id, subscription_id, invoice_id,
        is_first_paid, amount, currency
      ) values (
        v_attr.city_id, v_attr.id, p_driver_id, p_subscription_id, p_invoice_id,
        false, p_amount, coalesce(nullif(btrim(p_currency), ''), 'SAR')
      );
      return jsonb_build_object('ok', true, 'recorded', false, 'reason', 'RENEWAL_CAP_REACHED');
    end if;
    v_percent := referral_setting(v_attr.city_id, 'referral_renewal_percent', 10);
  end if;

  v_amount := round(p_amount * v_percent / 100.0, 2);
  if v_amount <= 0 then
    insert into referral_subscription_events (
      city_id, attribution_id, driver_id, subscription_id, invoice_id,
      is_first_paid, amount, currency
    ) values (
      v_attr.city_id, v_attr.id, p_driver_id, p_subscription_id, p_invoice_id,
      v_is_first, p_amount, coalesce(nullif(btrim(p_currency), ''), 'SAR')
    );
    return jsonb_build_object('ok', true, 'recorded', false, 'reason', 'ZERO_COMMISSION');
  end if;

  insert into referral_subscription_events (
    city_id, attribution_id, driver_id, subscription_id, invoice_id,
    is_first_paid, amount, currency
  ) values (
    v_attr.city_id, v_attr.id, p_driver_id, p_subscription_id, p_invoice_id,
    v_is_first, p_amount, coalesce(nullif(btrim(p_currency), ''), 'SAR')
  );

  insert into commission_ledger (
    city_id, marketer_id, attribution_id, kind, reason, amount, currency,
    subscription_id, payment_ref
  ) values (
    v_attr.city_id, v_attr.marketer_id, v_attr.id,
    case when v_is_first then 'first_subscription'::commission_kind else 'renewal'::commission_kind end,
    case when v_is_first then 'عمولة أول اشتراك مدفوع لسائق مُحال' else 'عمولة تجديد اشتراك لسائق مُحال' end,
    v_amount, coalesce(nullif(btrim(p_currency), ''), 'SAR'),
    p_subscription_id, coalesce(p_invoice_id::text, null)
  );

  return jsonb_build_object(
    'ok', true, 'recorded', true, 'is_first_paid', v_is_first,
    'percent', v_percent, 'commission', v_amount
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', true, 'recorded', false, 'reason', 'ALREADY_RECORDED');
end;
$$;

-- ----------------------------------------------------------------------------
-- إنشاءُ مسوّقِ سائقٍ شريكٍ (Idempotent): يُنادى عندَ نجاحِ تسجيلِ السائقِ —
--   فيحصلُ على رابطِ إحالتِهِ فوراً بلا حسابٍ تسويقيٍّ منفصلٍ. الفصلُ بينَ
--   صلاحيّاتِ العملِ كسائقٍ وصلاحيّاتِ التسويقِ في طبقةِ التطبيق، لا في القاعدة.
-- ----------------------------------------------------------------------------
create or replace function referral_ensure_driver_marketer(p_driver_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_driver drivers%rowtype;
  v_user users%rowtype;
  v_marketer referral_marketers%rowtype;
  v_code referral_codes%rowtype;
begin
  select * into v_driver from drivers where id = p_driver_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'DRIVER_NOT_FOUND');
  end if;
  select * into v_user from users where id = v_driver.user_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'USER_NOT_FOUND');
  end if;

  select * into v_marketer from referral_marketers where driver_id = p_driver_id;
  if found then
    select * into v_code from referral_codes
     where marketer_id = v_marketer.id and status = 'active' limit 1;
    return jsonb_build_object(
      'ok', true, 'created', false,
      'marketer_id', v_marketer.id,
      'code', coalesce(v_code.code, null)
    );
  end if;

  -- سائقٌ له سجلُّ مسوّقٍ مستقلٍّ سابقٌ على هويّةِ تيليجرامِ نفسِها: يُربطُ السجلُّ
  -- القائمُ بالسائقِ (ترقيةُ دورٍ) ولا يُنشأُ سجلٌّ ثانٍ — قيدُ التفرّدِ يحسمُ السباق.
  select * into v_marketer from referral_marketers where telegram_id = v_user.telegram_id;
  if found then
    update referral_marketers
       set kind = 'driver', driver_id = p_driver_id, updated_at = now()
     where id = v_marketer.id
     returning * into v_marketer;
  else
    insert into referral_marketers (city_id, kind, driver_id, telegram_id, telegram_username, full_name)
    values (v_driver.city_id, 'driver', p_driver_id, v_user.telegram_id, v_user.telegram_username,
            coalesce(nullif(btrim(v_user.full_name), ''), 'كابتن وَصْلَة'))
    returning * into v_marketer;
  end if;

  if not exists (select 1 from referral_codes where marketer_id = v_marketer.id and status = 'active') then
    insert into referral_codes (city_id, marketer_id, code)
    values (v_marketer.city_id, v_marketer.id, referral_generate_code())
    returning * into v_code;
  end if;

  return jsonb_build_object(
    'ok', true, 'created', true,
    'marketer_id', v_marketer.id,
    'code', v_code.code
  );
exception
  when unique_violation then
    select * into v_marketer from referral_marketers where driver_id = p_driver_id;
    if found then
      select coalesce(max(code), null) into v_code from referral_codes
       where marketer_id = v_marketer.id and status = 'active';
      return jsonb_build_object('ok', true, 'created', false,
        'marketer_id', v_marketer.id, 'code', v_code.code);
    end if;
    return jsonb_build_object('ok', false, 'error', 'CONFLICT');
end;
$$;

-- ----------------------------------------------------------------------------
-- تسجيلُ مسوّقٍ مستقلٍّ: أيُّ شخصٍ بلا حسابِ سائقٍ ولا عميلٍ — الاسمُ والبريدُ
--   والهاتفُ وهويّةُ تيليجرامِ (منَ الجلسةِ الموقَّعةِ، لا منَ الجسمِ) وموافقةُ
--   الشروطِ. كودٌ فريدٌ فوراً.
-- ----------------------------------------------------------------------------
create or replace function referral_register_independent_marketer(
  p_telegram_id bigint,
  p_city_id uuid,
  p_full_name text,
  p_email text,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_marketer referral_marketers%rowtype;
  v_code referral_codes%rowtype;
begin
  if v_name is null or length(v_name) < 3 or length(v_name) > 120 then
    return jsonb_build_object('ok', false, 'error', 'NAME_INVALID');
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('ok', false, 'error', 'EMAIL_INVALID');
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9]{8,15}$' then
    return jsonb_build_object('ok', false, 'error', 'PHONE_INVALID');
  end if;
  if not exists (select 1 from cities where id = p_city_id and is_active) then
    return jsonb_build_object('ok', false, 'error', 'CITY_NOT_AVAILABLE');
  end if;
  if exists (select 1 from referral_marketers where telegram_id = p_telegram_id) then
    select * into v_marketer from referral_marketers where telegram_id = p_telegram_id;
    select * into v_code from referral_codes
     where marketer_id = v_marketer.id and status = 'active' limit 1;
    return jsonb_build_object('ok', true, 'created', false,
      'marketer_id', v_marketer.id, 'code', v_code.code);
  end if;

  insert into referral_marketers (
    city_id, kind, telegram_id, full_name, email, phone, terms_accepted_at, status
  ) values (
    p_city_id, 'independent', p_telegram_id, v_name, v_email, v_phone, now(), 'active'
  ) returning * into v_marketer;

  insert into referral_codes (city_id, marketer_id, code)
  values (p_city_id, v_marketer.id, referral_generate_code())
  returning * into v_code;

  return jsonb_build_object('ok', true, 'created', true,
    'marketer_id', v_marketer.id, 'code', v_code.code);
end;
$$;

-- ----------------------------------------------------------------------------
-- تصحيحُ إسنادٍ خاطئٍ — للإدارةِ وحدها (تُستدعى من مسارٍ مصرَّحٍ للإدارةِ):
--   الإسنادُ القديمُ يوسَمُ reassigned (لا يُحذفُ سجلُّه) ويُنشأُ إسنادٌ فعّالٌ
--   جديدٌ، واستحقاقاتُ الإسنادِ القديمِ غيرِ المدفوعةِ تُعكسُ، وكلُّ ذلكَ في
--   معاملةٍ واحدةٍ مع سجلِّ تدقيقٍ بهويّةِ المنفِّذِ والسببِ.
-- ----------------------------------------------------------------------------
create or replace function referral_reassign_attribution(
  p_user_id uuid,
  p_new_marketer_id uuid,
  p_reason text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old referral_attributions%rowtype;
  v_new_code referral_codes%rowtype;
  v_kind text;
  v_city uuid;
  v_required integer;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or length(v_reason) < 3 then
    return jsonb_build_object('ok', false, 'error', 'REASON_REQUIRED');
  end if;
  if not exists (select 1 from referral_marketers where id = p_new_marketer_id and status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_ACTIVE');
  end if;

  select * into v_old from referral_attributions
   where user_id = p_user_id and status = 'active' for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ATTRIBUTION_NOT_FOUND');
  end if;
  if v_old.marketer_id = p_new_marketer_id then
    return jsonb_build_object('ok', false, 'error', 'SAME_MARKETER');
  end if;

  v_kind := v_old.kind;
  v_city := v_old.city_id;
  select * into v_new_code from referral_codes
   where marketer_id = p_new_marketer_id and status = 'active' limit 1;

  update referral_attributions
     set status = 'reassigned', updated_at = now()
   where id = v_old.id;

  v_required := case v_kind
    when 'driver' then referral_setting(v_city, 'referral_driver_required_orders', 5)::int
    else referral_setting(v_city, 'referral_customer_required_orders', 3)::int
  end;

  insert into referral_attributions (city_id, user_id, marketer_id, code, kind, source, campaign_key)
  values (v_city, p_user_id, p_new_marketer_id, v_new_code.code, v_kind, v_old.source, v_old.campaign_key);
  insert into referral_progress (city_id, attribution_id, required_orders)
  values (v_city, (select id from referral_attributions
                    where user_id = p_user_id and status = 'active' limit 1), v_required);

  -- استحقاقاتُ الإسنادِ القديمِ غيرِ المنتهيةِ تُعكسُ (لا يُدفعُ عن إسنادٍ مُصحَّح).
  update commission_ledger
     set status = 'reversed', decided_by = p_actor, decided_at = now(), updated_at = now()
   where attribution_id = v_old.id and status in ('pending', 'under_review', 'approved', 'payable');

  insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
  values (
    v_city, p_actor, 'reassign_attribution', 'referral_attributions', v_old.id::text,
    jsonb_build_object(
      'user_id', p_user_id,
      'from_marketer_id', v_old.marketer_id,
      'to_marketer_id', p_new_marketer_id,
      'kind', v_kind
    ),
    v_reason
  );

  return jsonb_build_object('ok', true, 'reassigned', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- استبدالُ مكافآتِ السائقِ الشريكِ برصيدِ اشتراكٍ — قرارُ المالكِ 2026-11-10:
--   «بإمكانِ السائقينَ استبدالُ أموالِهم باشتراكاتٍ شهريّةٍ». لا يُنتظرُ فيهِ
--   أجلُ الصرفِ النقديِّ (٦ أشهرٍ) بل اعتمادُ الإدارةِ وحدَهُ: القبولُ المسبقُ
--   ببقاءِ المالِ داخلَ المنصّةِ أخفُّ خطراً منَ الصرفِ النقديِّ.
--   ذرّيٌّ وإثباتٌ لكلِّ بندٍ في الدفترِ (idempotency_key = referral:<ledger_id>)
--   فلا يُحوَّلُ البندُ مرتينِ مهما تكرّرَ النداءُ أو تزامن.
-- ----------------------------------------------------------------------------
create or replace function referral_convert_commission_to_credit(
  p_marketer_id uuid,
  p_actor text default 'self'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_marketer referral_marketers%rowtype;
  v_wallet subscription_wallets%rowtype;
  v_total numeric(10,2) := 0;
  v_count integer := 0;
  v_payout commission_payouts%rowtype;
  v_row record;
begin
  select * into v_marketer from referral_marketers
   where id = p_marketer_id and status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_FOUND');
  end if;
  -- المسارُ للسائقِ الشريكِ وحده: المستقلُّ لا اشتراكَ لهُ يُخفَّض.
  if v_marketer.kind <> 'driver' or v_marketer.driver_id is null then
    return jsonb_build_object('ok', false, 'error', 'NOT_A_DRIVER_PARTNER');
  end if;

  select coalesce(sum(l.amount), 0), count(*)
    into v_total, v_count
    from commission_ledger l
   where l.marketer_id = p_marketer_id
     and l.status in ('approved', 'payable')
     and l.payout_id is null;

  if v_count = 0 or v_total <= 0 then
    return jsonb_build_object('ok', true, 'converted', false, 'reason', 'NOTHING_APPROVED_UNPAID');
  end if;

  insert into subscription_wallets (city_id, driver_id, currency)
  values (v_marketer.city_id, v_marketer.driver_id, 'SAR')
  on conflict (driver_id) do nothing;
  select * into v_wallet from subscription_wallets where driver_id = v_marketer.driver_id;

  insert into commission_payouts (city_id, marketer_id, amount, currency, status, method, notes, paid_at)
  values (v_marketer.city_id, p_marketer_id, v_total, 'SAR', 'paid', 'subscription_credit',
          'استبدال مكافآت الإحالة برصيد اشتراك', now())
  returning * into v_payout;

  for v_row in
    select l.id, l.amount
      from commission_ledger l
     where l.marketer_id = p_marketer_id
       and l.status in ('approved', 'payable')
       and l.payout_id is null
     order by l.created_at
     for update
  loop
    insert into subscription_wallet_entries (
      city_id, wallet_id, driver_id, entry_kind, direction, amount_minor,
      currency, idempotency_key, reason, reference
    ) values (
      v_marketer.city_id, v_wallet.id, v_marketer.driver_id, 'referral_reward', 'credit',
      (v_row.amount * 100)::integer, 'SAR',
      'referral:' || v_row.id::text,
      'مكافأة إحالة مُستبدلة برصيد اشتراك',
      'commission_ledger:' || v_row.id::text
    );
    update commission_ledger
       set status = 'paid', paid_at = now(), payout_id = v_payout.id, updated_at = now()
     where id = v_row.id;
  end loop;

  insert into referral_audit_log (city_id, actor, action, entity, entity_id, details)
  values (
    v_marketer.city_id, p_actor, 'convert_commission_to_credit', 'commission_payouts',
    v_payout.id::text,
    jsonb_build_object('marketer_id', p_marketer_id, 'amount', v_total, 'entries', v_count)
  );

  return jsonb_build_object('ok', true, 'converted', true,
    'amount', v_total, 'entries', v_count, 'payout_id', v_payout.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- صرفٌ نقديٌّ منَ الإدارةِ — قرارُ المالكِ 2026-11-10: لا نظامَ دفعٍ فعليّاً،
--   فالصرفُ قيدٌ إداريٌّ موثّق. لا يُصرَفُ بندٌ قبلَ أجلِ أهليّتِهِ (٦ أشهرٍ
--   للسائقِ الشريكِ و٤ للمستقلِّ)، ولا بندٌ معتمدٌ لم يصلْ حالةَ approved/payable،
--   ولا بندٌ صُرفَ أو عُكسَ قبلُ. كلُّ صرفٍ دفعةٌ موثّقةٌ وسجلُّ تدقيقٍ.
-- ----------------------------------------------------------------------------
create or replace function referral_pay_commissions(
  p_marketer_id uuid,
  p_ledger_ids uuid[],
  p_method text,
  p_notes text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_marketer referral_marketers%rowtype;
  v_total numeric(10,2) := 0;
  v_count integer := 0;
  v_payout commission_payouts%rowtype;
  v_row record;
begin
  select * into v_marketer from referral_marketers where id = p_marketer_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_FOUND');
  end if;
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    return jsonb_build_object('ok', false, 'error', 'ACTOR_REQUIRED');
  end if;

  for v_row in
    select l.id, l.amount, l.eligible_at
      from commission_ledger l
     where l.marketer_id = p_marketer_id
       and l.id = any(coalesce(p_ledger_ids, array[]::uuid[]))
     order by l.created_at
     for update
  loop
    if v_row.eligible_at > now() then
      return jsonb_build_object('ok', false, 'error', 'NOT_YET_ELIGIBLE',
        'ledger_id', v_row.id, 'eligible_at', v_row.eligible_at);
    end if;
  end loop;

  select coalesce(sum(l.amount), 0), count(*)
    into v_total, v_count
    from commission_ledger l
   where l.marketer_id = p_marketer_id
     and l.id = any(coalesce(p_ledger_ids, array[]::uuid[]))
     and l.status in ('approved', 'payable')
     and l.payout_id is null;

  if v_count = 0 or v_total <= 0 then
    return jsonb_build_object('ok', true, 'paid', false, 'reason', 'NOTHING_PAYABLE');
  end if;

  insert into commission_payouts (city_id, marketer_id, amount, currency, status, method, notes, paid_at)
  values (v_marketer.city_id, p_marketer_id, v_total, 'SAR', 'paid',
          coalesce(nullif(btrim(p_method), ''), 'manual_transfer'),
          nullif(btrim(coalesce(p_notes, '')), ''), now())
  returning * into v_payout;

  update commission_ledger
     set status = 'paid', paid_at = now(), payout_id = v_payout.id,
         decided_by = p_actor, decided_at = now(), updated_at = now()
   where marketer_id = p_marketer_id
     and id = any(p_ledger_ids)
     and status in ('approved', 'payable')
     and payout_id is null;

  insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
  values (
    v_marketer.city_id, p_actor, 'pay_commissions', 'commission_payouts', v_payout.id::text,
    jsonb_build_object('marketer_id', p_marketer_id, 'amount', v_total, 'entries', v_count),
    nullif(btrim(coalesce(p_notes, '')), '')
  );

  return jsonb_build_object('ok', true, 'paid', true,
    'amount', v_total, 'entries', v_count, 'payout_id', v_payout.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- قرارٌ إداريٌّ على بندِ دفترِ عمولاتٍ — للإدارةِ وحدها: مراجعةٌ (تعليقٌ للاشتباهِ)
--   أو اعتمادٌ (يصيرُ صالحاً للصرفِ أو الاستبدالِ) أو رفضٌ (احتيالٌ أو خطأٌ).
--   البندُ المدفوعُ أو المعكوسُ نهائيٌّ لا يُعادُ فتحُهُ، وكلُّ قرارٍ موثَّقٌ بمنفِّذِهِ
--   وسببِهِ في البندِ وسجلِّ التدقيقِ.
-- ----------------------------------------------------------------------------
create or replace function referral_decide_commission(
  p_ledger_id uuid,
  p_decision text,
  p_actor text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row commission_ledger%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_decision not in ('under_review', 'approved', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'DECISION_INVALID');
  end if;
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    return jsonb_build_object('ok', false, 'error', 'ACTOR_REQUIRED');
  end if;
  if p_decision = 'rejected' and v_reason is null then
    return jsonb_build_object('ok', false, 'error', 'REASON_REQUIRED');
  end if;

  select * into v_row from commission_ledger where id = p_ledger_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'LEDGER_NOT_FOUND');
  end if;
  if v_row.status in ('paid', 'reversed', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'ENTRY_FINAL', 'status', v_row.status);
  end if;

  update commission_ledger
     set status = p_decision::commission_status,
         decided_by = p_actor, decided_at = now(), updated_at = now()
   where id = p_ledger_id;

  insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
  values (
    v_row.city_id, p_actor, 'decide_commission', 'commission_ledger', p_ledger_id::text,
    jsonb_build_object('from_status', v_row.status, 'to_status', p_decision), v_reason
  );

  return jsonb_build_object('ok', true, 'status', p_decision);
end;
$$;

-- ----------------------------------------------------------------------------
-- ملخّصُ مسوّقٍ للوحاتِهِ: الزياراتُ (الكلُّ والفريدةُ)، التسجيلاتُ، والتصنيفاتُ
--   الثلاثةُ (مؤهّلون / قيدَ الإنجازِ / دونَ طلباتٍ مكتملةٍ) لكلِّ نوعٍ،
--   والسائقونَ المدفوعونَ، وملخّصُ الدفترِ الماليِّ.
-- ----------------------------------------------------------------------------
create or replace function referral_marketer_summary(p_marketer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code text;
  v_visits bigint;
  v_unique_visitors bigint;
  v_registrations bigint;
  v_drivers jsonb;
  v_customers jsonb;
  v_paid_drivers bigint;
  v_ledger jsonb;
begin
  select coalesce(max(code), '') into v_code
    from referral_codes where marketer_id = p_marketer_id and status = 'active';

  select count(*), count(distinct visitor_hash)
    into v_visits, v_unique_visitors
    from referral_visits where code = v_code;

  select count(*) into v_registrations
    from referral_attributions where marketer_id = p_marketer_id and status = 'active';

  select jsonb_build_object(
    'total', count(*),
    'qualified', count(*) filter (where p.qualified_at is not null),
    'in_progress', count(*) filter (where p.qualified_at is null and p.completed_orders > 0),
    'no_completed_orders', count(*) filter (where p.qualified_at is null and p.completed_orders = 0),
    'paid_subscribers', count(*) filter (where exists (
      select 1 from referral_subscription_events e
       where e.attribution_id = a.id and e.is_first_paid
    ))
  ) into v_drivers
  from referral_attributions a
  join referral_progress p on p.attribution_id = a.id
  where a.marketer_id = p_marketer_id and a.status = 'active' and a.kind = 'driver';

  select jsonb_build_object(
    'total', count(*),
    'qualified', count(*) filter (where p.qualified_at is not null),
    'in_progress', count(*) filter (where p.qualified_at is null and p.completed_orders > 0),
    'no_completed_orders', count(*) filter (where p.qualified_at is null and p.completed_orders = 0)
  ) into v_customers
  from referral_attributions a
  join referral_progress p on p.attribution_id = a.id
  where a.marketer_id = p_marketer_id and a.status = 'active' and a.kind = 'customer';

  select count(*) into v_paid_drivers
    from referral_subscription_events e
    join referral_attributions a on a.id = e.attribution_id
   where a.marketer_id = p_marketer_id and a.status = 'active' and e.is_first_paid;

  select jsonb_build_object(
    'pending', coalesce(sum(amount) filter (where status = 'pending'), 0),
    'under_review', coalesce(sum(amount) filter (where status = 'under_review'), 0),
    'approved', coalesce(sum(amount) filter (where status in ('approved', 'payable')), 0),
    'paid', coalesce(sum(amount) filter (where status = 'paid'), 0),
    'reversed', coalesce(sum(amount) filter (where status = 'reversed'), 0),
    'rejected', coalesce(sum(amount) filter (where status = 'rejected'), 0),
    'currency', coalesce(max(currency), 'SAR')
  ) into v_ledger
  from commission_ledger
  where marketer_id = p_marketer_id;

  return jsonb_build_object(
    'ok', true,
    'code', v_code,
    'visits', jsonb_build_object('total', v_visits, 'unique_visitors', v_unique_visitors,
      'without_registration', greatest(v_visits - v_registrations, 0)),
    'registrations', v_registrations,
    'drivers', coalesce(v_drivers, jsonb_build_object('total', 0, 'qualified', 0, 'in_progress', 0, 'no_completed_orders', 0, 'paid_subscribers', 0)),
    'customers', coalesce(v_customers, jsonb_build_object('total', 0, 'qualified', 0, 'in_progress', 0, 'no_completed_orders', 0)),
    'paid_drivers', v_paid_drivers,
    'ledger', v_ledger
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- قائمةُ إحالاتِ مسوّقٍ (للوحةِ المسوّقِ والسائقِ — بياناتٌ محدودةٌ تحترمُ
--   الخصوصيّةَ: الاسمُ الأولُ وحالةُ التقدُّمِ فقط، لا هاتفَ ولا بياناتٍ ماليّةً).
-- ----------------------------------------------------------------------------
create or replace function referral_marketer_referrals(
  p_marketer_id uuid,
  p_kind text,
  p_limit integer default 100,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_kind not in ('driver', 'customer') then
    return jsonb_build_object('ok', false, 'error', 'KIND_INVALID');
  end if;
  return jsonb_build_object(
    'ok', true,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', a.kind,
        'display_name', case
          when a.kind = 'driver' then 'كابتن'
          else split_part(coalesce(u.full_name, 'عميل'), ' ', 1)
        end,
        'completed_orders', p.completed_orders,
        'required_orders', p.required_orders,
        'qualified', p.qualified_at is not null,
        'paid_subscriber', exists (
          select 1 from referral_subscription_events e
           where e.attribution_id = a.id and e.is_first_paid
        ),
        'attributed_at', a.attributed_at
      ) order by a.attributed_at desc)
      from referral_attributions a
      join referral_progress p on p.attribution_id = a.id
      left join users u on u.id = a.user_id
      where a.marketer_id = p_marketer_id
        and a.status = 'active'
        and a.kind = p_kind
      limit greatest(least(coalesce(p_limit, 100), 200), 1)
      offset greatest(coalesce(p_offset, 0), 0)
    ), jsonb_build_array())
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- سحبُ التنفيذِ منَ الأدوارِ العامةِ (طبقةُ سطحِ الصلاحياتِ ٢): PostgreSQL يمنحُ
-- PUBLIC تنفيذَ كلِّ دالةٍ جديدةٍ صامتةً، وكلَّ دالّةٍ من دوالّنا لا يناديها
-- إلّا البوّابةُ بجلسةٍ موقَّعةٍ أو مسؤولٌ محقَّقٌ — فلا مكانَ لتنفيذٍ مجهولٍ.
-- والسحبُ هنا إعلانٌ مطابِقٌ للقاعدةِ لا دليلٌ على الجدارِ (`SEC-07`).
-- ------------------------------------------------------------------------------
revoke all on function referral_bind_user(bigint,uuid,text,referral_channel,text) from public, anon, authenticated;
revoke all on function referral_convert_commission_to_credit(uuid,text) from public, anon, authenticated;
revoke all on function referral_count_order_for_user(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function referral_decide_commission(uuid,text,text,text) from public, anon, authenticated;
revoke all on function referral_ensure_driver_marketer(uuid) from public, anon, authenticated;
revoke all on function referral_generate_code() from public, anon, authenticated;
revoke all on function referral_marketer_referrals(uuid,text,integer,integer) from public, anon, authenticated;
revoke all on function referral_marketer_summary(uuid) from public, anon, authenticated;
revoke all on function referral_pay_commissions(uuid,uuid[],text,text,text) from public, anon, authenticated;
revoke all on function referral_reassign_attribution(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function referral_record_completed_order(uuid) from public, anon, authenticated;
revoke all on function referral_record_start(bigint,text,referral_channel,text) from public, anon, authenticated;
revoke all on function referral_record_subscription_payment(uuid,uuid,uuid,numeric,text) from public, anon, authenticated;
revoke all on function referral_record_visit(text,referral_channel,text,text,bigint,text) from public, anon, authenticated;
revoke all on function referral_register_independent_marketer(bigint,uuid,text,text,text) from public, anon, authenticated;
revoke all on function referral_resolve_code(text) from public, anon, authenticated;
revoke all on function referral_setting(uuid,text,numeric) from public, anon, authenticated;
