-- migration-phase: expand
-- ============================================================================
-- الغرض: `WR-48` — دوالُّ استقطابِ المسوّقينَ (Partner-to-Partner) فوقَ منظومةِ
--   `WR-45` نفسِها: الزيارةُ والإسنادُ والعدُّ والاستحقاقُ والتصحيحُ والتعليقُ.
--   قرارُ المالكِ 2026-11-11 — مكافأةٌ واحدةٌ ١٠٠ ريالٍ لصاحبِ الدعوةِ عندَ بلوغِ
--   المسوّقِ المستقطَبِ ١٠ مستخدمينَ مؤهَّلينَ مختلفينَ؛ ومكافآتُ المستقطَبِ
--   المباشرةُ (١٠ ريالاتٍ لكلِّ مؤهَّلٍ) باقيةٌ كما هيَ بلا مسٍّ لمبالغِها أو
--   شروطِها أو آجالِ صرفِها.
-- الحالة: منفَّذ فعلياً — 2026-11-11.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/referral/referral-store.ts` ·
--   `apps/gateway/src/admin/referral-queries.ts`
--
-- ## القواعدُ المطبَّقةُ
--   - First-Touch: أقدمُ زيارةِ استقطابٍ صالحةٍ (بوتُ الشركاءِ بهويّةِ تيليجرامَ
--     الموثّقةِ) ضمنَ نافذةِ الإسنادِ تُثبَّتُ **لحظةَ إنشاءِ حسابِ المسوّقِ وحدَها**؛
--     مسوّقٌ قائمٌ لا يُستقطَبُ ثانيةً، ولا استقطابَ ذاتيّاً، ولا تبديلَ إلا إداريّاً
--     بسببٍ وتدقيق.
--   - العدُّ بالمستخدمِ الفريدِ: إسنادٌ فعّالٌ واحدٌ لكلِّ مستخدمٍ (قيدُ `WR-45`)
--     فالشخصُ بدورَينِ يُعدُّ مرّةً، والتأهّلُ هوَ ختمُ `referral_progress.qualified_at`
--     (٥ طلباتٍ مكتملةٍ للسائقِ و٣ للعميلِ منَ الحالةِ الخادميّةِ `completed`)، ولا
--     يُعدُّ مؤهَّلٌ رُفضَت مكافأتُه أو عُكسَت.
--   - الاستحقاقُ ذرّيٌّ: قفلُ صفِّ العلاقةِ `for update` ثمَّ العدُّ ثمَّ الإدراجُ، وقيدٌ
--     فريدٌ جزئيٌّ (`commission_ledger_unique_recruitment`) يحسمُ أيَّ سباقٍ متبقٍّ.
--   - الاشتباهُ يُعلِّقُ (`under_review`) ولا يدفع؛ والعكسُ يوسِمُ `reversed` ولا يحذف.
--   - لا مستوياتٍ: المكافأةُ لصاحبِ الدعوةِ المباشرِ وحدَه، ولا دالّةَ هنا تمشي سلسلة.
--
-- ## التراجع
--   الدوالُّ الجديدةُ تُسحَبُ بـ`drop function if exists`؛ والمستبدَلةُ
--   (`referral_record_completed_order` · `referral_ensure_driver_marketer` ·
--   `referral_register_independent_marketer` · `referral_reassign_attribution` ·
--   `referral_decide_commission` · `referral_marketer_summary`) تبقى متوافقةَ
--   التوقيعِ والمفاتيحِ — الإضافاتُ مفاتيحُ جديدةٌ لا يقرؤها القديمُ.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- العدُّ: مؤهَّلو المسوّقِ المختلفونَ (سائقونَ · عملاءُ · المجموعُ) — مصدرٌ واحدٌ
--   يقرؤه الاستحقاقُ واللوحتانِ فلا يختلفُ رقمٌ بينَها.
-- ----------------------------------------------------------------------------
create or replace function referral_recruit_qualified_counts(p_marketer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'drivers', count(distinct a.user_id) filter (where a.kind = 'driver'),
    'customers', count(distinct a.user_id) filter (where a.kind = 'customer'),
    'total', count(distinct a.user_id)
  )
  from referral_attributions a
  join referral_progress p on p.attribution_id = a.id
  where a.marketer_id = p_marketer_id
    and a.status = 'active'
    and p.qualified_at is not null
    and not exists (
      select 1 from commission_ledger l
       where l.attribution_id = a.id
         and l.kind in ('driver_qualification', 'customer_qualification')
         and l.status in ('rejected', 'reversed')
    );
$$;

-- ----------------------------------------------------------------------------
-- زيارةُ رابطِ استقطابٍ من بوتِ الشركاءِ (`/start partner_<CODE>`): هويّةُ تيليجرامَ
--   من تحديثِ الويبهوكِ الموثَّقِ بسرِّه (لا منَ المستخدم). تكرارُ /start لا يكرّرُ
--   الصفَّ في ٢٤ ساعة. الزيارةُ وحدَها لا تُنشئُ علاقةً ولا مكافأة.
-- ----------------------------------------------------------------------------
create or replace function referral_record_recruit_start(
  p_telegram_id bigint,
  p_code text,
  p_campaign_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_resolved jsonb;
  v_code text;
  v_self boolean;
  v_existing boolean;
begin
  if p_telegram_id is null or p_telegram_id <= 0 then
    return jsonb_build_object('ok', false, 'error', 'TELEGRAM_ID_INVALID');
  end if;
  v_resolved := referral_resolve_code(p_code);
  if not (v_resolved ->> 'ok')::boolean then
    return v_resolved;
  end if;
  v_code := v_resolved ->> 'code';
  v_self := exists (
    select 1 from referral_marketers
     where id = (v_resolved ->> 'marketer_id')::uuid and telegram_id = p_telegram_id
  );
  v_existing := exists (select 1 from referral_marketers where telegram_id = p_telegram_id);

  if exists (
    select 1 from referral_visits
     where telegram_id = p_telegram_id
       and code = v_code
       and channel = 'bot_partners'
       and target = 'marketer'
       and created_at > now() - interval '24 hours'
  ) then
    return jsonb_build_object('ok', true, 'deduplicated', true, 'code', v_code,
      'self', v_self, 'already_marketer', v_existing);
  end if;

  insert into referral_visits (city_id, code, channel, target, visitor_hash, telegram_id, campaign_key)
  values ((v_resolved ->> 'city_id')::uuid, v_code, 'bot_partners', 'marketer', null, p_telegram_id,
          nullif(btrim(coalesce(p_campaign_key, '')), ''));

  return jsonb_build_object('ok', true, 'deduplicated', false, 'code', v_code,
    'self', v_self, 'already_marketer', v_existing);
end;
$$;

-- ----------------------------------------------------------------------------
-- تثبيتُ علاقةِ الاستقطابِ — يُنادى **داخلَ معاملةِ إنشاءِ حسابِ المسوّقِ** فقط
--   (`referral_register_independent_marketer` · `referral_ensure_driver_marketer`
--   حينَ يُنشأُ سجلٌّ جديدٌ). أقدمُ زيارةِ استقطابٍ صالحةٍ تُثبَّتُ؛ صاحبُ دعوةٍ
--   موقوفٌ أو كودٌ معطّلٌ لا يُثبِّت؛ والهاتفُ أو البريدُ المطابقُ إشارةُ اشتباهٍ.
-- ----------------------------------------------------------------------------
create or replace function referral_bind_recruitment(p_recruit_marketer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recruit referral_marketers%rowtype;
  v_recruiter referral_marketers%rowtype;
  v_visit record;
  v_flags text[] := '{}';
  v_id uuid;
begin
  select * into v_recruit from referral_marketers where id = p_recruit_marketer_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_FOUND');
  end if;
  if exists (
    select 1 from referral_marketer_recruitments
     where recruit_marketer_id = p_recruit_marketer_id
  ) then
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'ALREADY_RECRUITED');
  end if;

  select v.code, v.city_id, v.created_at, c.marketer_id
    into v_visit
    from referral_visits v
    join referral_codes c on c.code = v.code and c.status = 'active'
    join referral_marketers m on m.id = c.marketer_id and m.status = 'active'
   where v.telegram_id = v_recruit.telegram_id
     and v.target = 'marketer'
     and v.channel = 'bot_partners'
     and m.id <> v_recruit.id
     and m.telegram_id <> v_recruit.telegram_id
     and v.created_at > now() - make_interval(
         days => referral_setting(c.city_id, 'referral_attribution_window_days', 30)::int
       )
   order by v.created_at asc
   limit 1;

  if not found then
    if exists (
      select 1 from referral_visits v
        join referral_codes c on c.code = v.code
        join referral_marketers m on m.id = c.marketer_id
       where v.telegram_id = v_recruit.telegram_id
         and v.target = 'marketer'
         and (m.id = v_recruit.id or m.telegram_id = v_recruit.telegram_id)
    ) then
      return jsonb_build_object('ok', true, 'bound', false, 'reason', 'SELF_RECRUITMENT');
    end if;
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'NO_PENDING_INVITE');
  end if;

  select * into v_recruiter from referral_marketers where id = v_visit.marketer_id;
  if v_recruit.phone is not null and v_recruit.phone = v_recruiter.phone then
    v_flags := array_append(v_flags, 'SAME_PHONE_AS_RECRUITER');
  end if;
  if v_recruit.email is not null and lower(v_recruit.email) = lower(v_recruiter.email) then
    v_flags := array_append(v_flags, 'SAME_EMAIL_AS_RECRUITER');
  end if;

  insert into referral_marketer_recruitments (
    city_id, recruiter_marketer_id, recruit_marketer_id, code, source,
    required_qualified, flags
  ) values (
    v_visit.city_id, v_recruiter.id, v_recruit.id, v_visit.code, 'bot_partners',
    greatest(referral_setting(v_visit.city_id, 'referral_recruit_required_qualified', 10)::int, 1),
    v_flags
  ) returning id into v_id;

  return jsonb_build_object('ok', true, 'bound', true, 'recruitment_id', v_id,
    'recruiter_marketer_id', v_recruiter.id, 'code', v_visit.code, 'flags', to_jsonb(v_flags));
exception
  when unique_violation then
    return jsonb_build_object('ok', true, 'bound', false, 'reason', 'ALREADY_RECRUITED');
end;
$$;

-- ----------------------------------------------------------------------------
-- تقييمُ علاقةِ استقطابٍ (Idempotent · آمنٌ تحتَ التزامن):
--   - العدُّ ≥ النصاب ولا مكافأةَ حيّةً ← بندٌ واحدٌ `marketer_recruitment` لصاحبِ
--     الدعوةِ بلقطةِ العدِّ ومرجعِ القاعدةِ وأجلِ صرفِ نوعِه (٦ أشهرٍ للسائقِ الشريكِ
--     و٤ للمستقلِّ — الإعداداتُ القائمةُ نفسُها)، `under_review` عندَ الاشتباه.
--   - العدُّ < النصاب ومكافأةٌ غيرُ مصروفةٍ ← تُعكسُ (`reversed`) بتدقيقٍ لا حذف؛
--     والمصروفةُ تُوثَّقُ للمراجعةِ الإداريّةِ ولا تُمسّ.
-- ----------------------------------------------------------------------------
create or replace function referral_evaluate_recruitment(
  p_recruit_marketer_id uuid,
  p_actor text default 'system'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec referral_marketer_recruitments%rowtype;
  v_recruiter referral_marketers%rowtype;
  v_recruit referral_marketers%rowtype;
  v_counts jsonb;
  v_drivers integer;
  v_customers integer;
  v_total integer;
  v_reward numeric;
  v_hold integer;
  v_bonus commission_ledger%rowtype;
  v_has_bonus boolean;
  v_reasons text[] := '{}';
  v_id uuid;
begin
  -- القفلُ أوّلاً ثمَّ العدُّ: معاملتانِ تُكمِلانِ العاشرَ معاً تتسلسلانِ هنا، والثانيةُ
  -- تقرأُ (بلقطةِ عبارةٍ جديدةٍ بعدَ القفلِ) ما ثبّتتهُ الأولى.
  select * into v_rec from referral_marketer_recruitments
   where recruit_marketer_id = p_recruit_marketer_id and status = 'active'
   for update;
  if not found then
    return jsonb_build_object('ok', true, 'evaluated', false, 'reason', 'NOT_RECRUITED');
  end if;

  v_counts := referral_recruit_qualified_counts(p_recruit_marketer_id);
  v_drivers := (v_counts ->> 'drivers')::int;
  v_customers := (v_counts ->> 'customers')::int;
  v_total := (v_counts ->> 'total')::int;

  select * into v_bonus from commission_ledger
   where recruitment_id = v_rec.id and kind = 'marketer_recruitment' and status <> 'reversed'
   order by created_at desc limit 1
   for update;
  v_has_bonus := found;

  if v_total >= v_rec.required_qualified then
    if v_rec.threshold_reached_at is null then
      update referral_marketer_recruitments set threshold_reached_at = now()
       where id = v_rec.id returning * into v_rec;
    end if;
    if v_has_bonus then
      return jsonb_build_object('ok', true, 'evaluated', true, 'created', false,
        'reason', 'ALREADY_REWARDED', 'ledger_id', v_bonus.id, 'total', v_total);
    end if;

    v_reward := referral_setting(v_rec.city_id, 'referral_recruit_reward', 100);
    if v_reward <= 0 then
      return jsonb_build_object('ok', true, 'evaluated', true, 'created', false,
        'reason', 'REWARD_DISABLED', 'total', v_total);
    end if;

    select * into v_recruiter from referral_marketers where id = v_rec.recruiter_marketer_id;
    select * into v_recruit from referral_marketers where id = v_rec.recruit_marketer_id;

    -- إشاراتُ الاشتباهِ: تعليقٌ للمراجعةِ لا رفضٌ آليّ.
    if v_recruiter.status <> 'active' then v_reasons := array_append(v_reasons, 'RECRUITER_NOT_ACTIVE'); end if;
    if v_recruit.status <> 'active' then v_reasons := array_append(v_reasons, 'RECRUIT_NOT_ACTIVE'); end if;
    v_reasons := v_reasons || v_rec.flags;
    -- صاحبُ الدعوةِ نفسُه بينَ مؤهَّلي المستقطَب (حسابٌ ثانٍ لنفسِ الشخص).
    if exists (
      select 1 from referral_attributions a
        join users u on u.id = a.user_id
       where a.marketer_id = v_recruit.id and a.status = 'active'
         and u.telegram_id = v_recruiter.telegram_id
    ) then
      v_reasons := array_append(v_reasons, 'RECRUITER_AMONG_QUALIFIED');
    end if;
    -- طلباتٌ دائريّةٌ: طلبُ تأهيلِ عميلٍ نفّذَهُ المستقطَبُ أو صاحبُ الدعوةِ كسائق،
    -- أو طلبُ تأهيلِ سائقٍ ركبَهُ أحدُهما — طلباتٌ مصطنعةٌ محتملة.
    if exists (
      select 1 from referral_order_events e
        join referral_attributions a on a.id = e.attribution_id
        join orders o on o.id = e.order_id
        left join drivers d on d.id = o.assigned_driver_id
        left join users du on du.id = d.user_id
        left join riders r on r.id = o.rider_id
        left join users ru on ru.id = r.user_id
       where a.marketer_id = v_recruit.id and a.status = 'active'
         and (
           (e.side = 'customer' and du.telegram_id in (v_recruit.telegram_id, v_recruiter.telegram_id))
           or (e.side = 'driver' and ru.telegram_id in (v_recruit.telegram_id, v_recruiter.telegram_id))
         )
    ) then
      v_reasons := array_append(v_reasons, 'SELF_SERVED_ORDERS');
    end if;

    v_hold := case v_recruiter.kind
      when 'driver' then referral_setting(v_rec.city_id, 'referral_payout_hold_months_driver', 6)::int
      else referral_setting(v_rec.city_id, 'referral_payout_hold_months_independent', 4)::int
    end;

    begin
      insert into commission_ledger (
        city_id, marketer_id, attribution_id, kind, reason, amount, status, eligible_at,
        recruitment_id, recruit_marketer_id, recruit_qualified_drivers,
        recruit_qualified_customers, recruit_qualified_total, recruit_threshold_reached_at,
        rule_ref
      ) values (
        v_rec.city_id, v_rec.recruiter_marketer_id, null, 'marketer_recruitment',
        'مكافأة استقطاب مسوّق: بلوغ المسوّق المستقطَب نصاب المستخدمين المؤهَّلين',
        v_reward,
        case when cardinality(v_reasons) > 0 then 'under_review'::commission_status
             else 'pending'::commission_status end,
        now() + make_interval(months => greatest(v_hold, 0)),
        v_rec.id, v_rec.recruit_marketer_id, v_drivers, v_customers, v_total,
        v_rec.threshold_reached_at,
        format('WR-48 · platform_settings: referral_recruit_required_qualified=%s · referral_recruit_reward=%s · hold_months=%s',
               v_rec.required_qualified, v_reward, v_hold)
      ) returning id into v_id;
    exception when unique_violation then
      return jsonb_build_object('ok', true, 'evaluated', true, 'created', false,
        'reason', 'ALREADY_REWARDED', 'total', v_total);
    end;

    if cardinality(v_reasons) > 0 then
      insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
      values (v_rec.city_id, coalesce(p_actor, 'system'), 'recruitment_bonus_held',
              'commission_ledger', v_id::text,
              jsonb_build_object('recruitment_id', v_rec.id, 'signals', to_jsonb(v_reasons),
                                 'total', v_total),
              'تعليق آلي للمراجعة: إشارات اشتباه');
    end if;

    return jsonb_build_object('ok', true, 'evaluated', true, 'created', true,
      'ledger_id', v_id, 'total', v_total, 'drivers', v_drivers, 'customers', v_customers,
      'under_review', cardinality(v_reasons) > 0, 'signals', to_jsonb(v_reasons));
  end if;

  -- دونَ النصاب: مكافأةٌ حيّةٌ سابقةٌ فقدت أساسَها (رفضُ تأهّلٍ أو تصحيحُ إسناد).
  if v_has_bonus then
    if v_bonus.status in ('pending', 'under_review', 'approved', 'payable') and v_bonus.payout_id is null then
      update commission_ledger
         set status = 'reversed', decided_by = coalesce(p_actor, 'system'),
             decided_at = now(), updated_at = now()
       where id = v_bonus.id;
      insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
      values (v_rec.city_id, coalesce(p_actor, 'system'), 'recruitment_bonus_reversed',
              'commission_ledger', v_bonus.id::text,
              jsonb_build_object('recruitment_id', v_rec.id, 'from_status', v_bonus.status,
                                 'total', v_total, 'required', v_rec.required_qualified),
              'انخفاض المؤهَّلين دون النصاب');
      return jsonb_build_object('ok', true, 'evaluated', true, 'reversed', true,
        'ledger_id', v_bonus.id, 'total', v_total);
    end if;
    if v_bonus.status = 'paid' and not exists (
      select 1 from referral_audit_log
       where action = 'recruitment_bonus_paid_below_threshold' and entity_id = v_bonus.id::text
    ) then
      insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
      values (v_rec.city_id, coalesce(p_actor, 'system'), 'recruitment_bonus_paid_below_threshold',
              'commission_ledger', v_bonus.id::text,
              jsonb_build_object('recruitment_id', v_rec.id, 'total', v_total,
                                 'required', v_rec.required_qualified),
              'مكافأة مصروفة انخفض أساسها — مراجعة إدارية');
    end if;
  end if;

  return jsonb_build_object('ok', true, 'evaluated', true, 'created', false,
    'total', v_total, 'drivers', v_drivers, 'customers', v_customers,
    'required', v_rec.required_qualified);
end;
$$;

-- ----------------------------------------------------------------------------
-- احتسابُ طلبٍ مكتملٍ — نسخةُ `WR-45` حرفاً مع خطوةٍ أخيرةٍ: تقييمُ استقطابِ
--   المسوّقَينِ المعنيَّينِ **بعدَ** العدِّ وبترتيبِ معرّفاتِهما (قفلانِ بترتيبٍ ثابتٍ
--   فلا جمودَ بينَ طلبَينِ متقاطعَين).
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
  v_marketer uuid;
  v_recruitment jsonb := jsonb_build_array();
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

  -- `WR-48`: تأهّلٌ جديدٌ يُقيِّمُ علاقةَ استقطابِ مسوّقِه (إن وُجدت).
  if exists (select 1 from jsonb_array_elements(v_results) r where (r ->> 'qualified') = 'true') then
    for v_marketer in
      select distinct a.marketer_id
        from referral_attributions a
       where a.status = 'active'
         and a.user_id in (v_rider_user_id, v_driver_user_id)
       order by a.marketer_id
    loop
      v_recruitment := v_recruitment || referral_evaluate_recruitment(v_marketer, 'system');
    end loop;
  end if;

  return jsonb_build_object('ok', true, 'results', v_results, 'recruitment', v_recruitment);
end;
$$;

-- ----------------------------------------------------------------------------
-- إنشاءُ مسوّقِ سائقٍ شريكٍ — نسخةُ `WR-45` معَ تثبيتِ علاقةِ الاستقطابِ **حينَ
--   يُنشأُ سجلٌّ جديدٌ فقط** (الترقيةُ من مستقلٍّ قائمٍ ليست حساباً جديداً).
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
  v_new boolean := false;
  v_recruitment jsonb;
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
    v_new := true;
  end if;

  if not exists (select 1 from referral_codes where marketer_id = v_marketer.id and status = 'active') then
    insert into referral_codes (city_id, marketer_id, code)
    values (v_marketer.city_id, v_marketer.id, referral_generate_code())
    returning * into v_code;
  end if;

  if v_new then
    v_recruitment := referral_bind_recruitment(v_marketer.id);
  end if;

  return jsonb_build_object(
    'ok', true, 'created', true,
    'marketer_id', v_marketer.id,
    'code', v_code.code,
    'recruitment', v_recruitment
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
-- تسجيلُ مسوّقٍ مستقلٍّ — نسخةُ `WR-45` معَ تثبيتِ علاقةِ الاستقطابِ في المعاملةِ
--   نفسِها عندَ الإنشاءِ الجديد. مسوّقٌ قائمٌ يُردُّ كما هوَ بلا علاقةٍ جديدة.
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
  v_recruitment jsonb;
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

  v_recruitment := referral_bind_recruitment(v_marketer.id);

  return jsonb_build_object('ok', true, 'created', true,
    'marketer_id', v_marketer.id, 'code', v_code.code,
    'recruited', coalesce((v_recruitment ->> 'bound')::boolean, false));
end;
$$;

-- ----------------------------------------------------------------------------
-- تصحيحُ إسنادِ مستخدمٍ — نسخةُ `WR-45` حرفاً معَ إعادةِ تقييمِ استقطابِ المسوّقَينِ
--   القديمِ والجديدِ (العدُّ يتغيّرُ لكليهما) بترتيبٍ ثابت.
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
  v_marketer uuid;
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

  for v_marketer in
    select m from unnest(array[v_old.marketer_id, p_new_marketer_id]) as m order by m
  loop
    perform referral_evaluate_recruitment(v_marketer, p_actor);
  end loop;

  return jsonb_build_object('ok', true, 'reassigned', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- قرارٌ إداريٌّ على بندِ الدفترِ — نسخةُ `WR-45` حرفاً معَ إعادةِ تقييمِ الاستقطابِ
--   حينَ يُرفضُ بندُ تأهّلٍ (المؤهَّلُ المرفوضُ لا يُعدُّ ضمنَ العشرة).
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

  if p_decision = 'rejected' and v_row.kind in ('driver_qualification', 'customer_qualification') then
    perform referral_evaluate_recruitment(v_row.marketer_id, p_actor);
  end if;

  return jsonb_build_object('ok', true, 'status', p_decision);
end;
$$;

-- ----------------------------------------------------------------------------
-- تصحيحٌ إداريٌّ لعلاقةِ استقطابٍ — الطريقُ الوحيدُ لتغييرِ صاحبِ الدعوةِ بعدَ
--   التسجيل: سببٌ إلزاميٌّ ومنفِّذٌ ووقتٌ في سجلِّ التدقيق؛ القديمُ يوسَمُ
--   `reassigned` (أو `removed` إن لم يُحدَّد بديل) ولا يُحذف، ومكافأتُه غيرُ
--   المصروفةِ تُعكس، ثمَّ تُقيَّمُ العلاقةُ الجديدةُ من العدِّ الحقيقيّ.
-- ----------------------------------------------------------------------------
create or replace function referral_reassign_recruitment(
  p_recruit_marketer_id uuid,
  p_new_recruiter_id uuid,
  p_reason text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old referral_marketer_recruitments%rowtype;
  v_new_code text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_reversed uuid[];
  v_new_id uuid;
begin
  if v_reason is null or length(v_reason) < 3 then
    return jsonb_build_object('ok', false, 'error', 'REASON_REQUIRED');
  end if;
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    return jsonb_build_object('ok', false, 'error', 'ACTOR_REQUIRED');
  end if;
  if p_new_recruiter_id is not null then
    if p_new_recruiter_id = p_recruit_marketer_id then
      return jsonb_build_object('ok', false, 'error', 'SELF_RECRUITMENT');
    end if;
    if not exists (select 1 from referral_marketers where id = p_new_recruiter_id and status = 'active') then
      return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_ACTIVE');
    end if;
  end if;

  select * into v_old from referral_marketer_recruitments
   where recruit_marketer_id = p_recruit_marketer_id and status = 'active'
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'RECRUITMENT_NOT_FOUND');
  end if;
  if v_old.recruiter_marketer_id = p_new_recruiter_id then
    return jsonb_build_object('ok', false, 'error', 'SAME_RECRUITER');
  end if;

  update referral_marketer_recruitments
     set status = case when p_new_recruiter_id is null then 'removed'::referral_attribution_status
                       else 'reassigned'::referral_attribution_status end
   where id = v_old.id;

  with reversed as (
    update commission_ledger
       set status = 'reversed', decided_by = p_actor, decided_at = now(), updated_at = now()
     where recruitment_id = v_old.id
       and kind = 'marketer_recruitment'
       and status in ('pending', 'under_review', 'approved', 'payable')
       and payout_id is null
     returning id
  )
  select coalesce(array_agg(id), '{}') into v_reversed from reversed;

  if p_new_recruiter_id is not null then
    select code into v_new_code from referral_codes
     where marketer_id = p_new_recruiter_id and status = 'active'
     order by created_at limit 1;
    insert into referral_marketer_recruitments (
      city_id, recruiter_marketer_id, recruit_marketer_id, code, source,
      required_qualified, flags, previous_recruitment_id
    ) values (
      v_old.city_id, p_new_recruiter_id, p_recruit_marketer_id, coalesce(v_new_code, v_old.code),
      v_old.source, v_old.required_qualified, '{}', v_old.id
    ) returning id into v_new_id;
  end if;

  insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
  values (
    v_old.city_id, p_actor,
    case when p_new_recruiter_id is null then 'remove_recruitment' else 'reassign_recruitment' end,
    'referral_marketer_recruitments', v_old.id::text,
    jsonb_build_object(
      'recruit_marketer_id', p_recruit_marketer_id,
      'from_recruiter_id', v_old.recruiter_marketer_id,
      'to_recruiter_id', p_new_recruiter_id,
      'new_recruitment_id', v_new_id,
      'reversed_ledger_ids', to_jsonb(v_reversed)
    ),
    v_reason
  );

  if v_new_id is not null then
    perform referral_evaluate_recruitment(p_recruit_marketer_id, p_actor);
  end if;

  return jsonb_build_object('ok', true, 'reassigned', true,
    'new_recruitment_id', v_new_id, 'reversed', cardinality(v_reversed));
end;
$$;

-- ----------------------------------------------------------------------------
-- تعليقُ مسوّقٍ مشتبهٍ بهِ أو إعادتُه — للإدارةِ بسببٍ وتدقيق. التعليقُ يُحيلُ
--   مكافآتِه غيرَ المصروفةِ (المباشرةَ ومكافأةَ استقطابِه إن كانَ صاحبَ دعوةٍ)
--   ومكافأةَ الاستقطابِ المبنيّةَ عليه (إن كانَ مستقطَباً) إلى `under_review`.
--   الإعادةُ لا تعتمدُ شيئاً آليّاً: البنودُ تبقى للقرارِ الإداريِّ واحداً واحداً.
-- ----------------------------------------------------------------------------
create or replace function referral_set_marketer_status(
  p_marketer_id uuid,
  p_status text,
  p_reason text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_marketer referral_marketers%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_held integer := 0;
begin
  if p_status not in ('active', 'suspended') then
    return jsonb_build_object('ok', false, 'error', 'STATUS_INVALID');
  end if;
  if v_reason is null or length(v_reason) < 3 then
    return jsonb_build_object('ok', false, 'error', 'REASON_REQUIRED');
  end if;
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    return jsonb_build_object('ok', false, 'error', 'ACTOR_REQUIRED');
  end if;

  select * into v_marketer from referral_marketers where id = p_marketer_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_FOUND');
  end if;
  if v_marketer.status = p_status then
    return jsonb_build_object('ok', true, 'changed', false, 'status', p_status);
  end if;

  update referral_marketers set status = p_status, updated_at = now() where id = p_marketer_id;

  if p_status = 'suspended' then
    with held as (
      update commission_ledger
         set status = 'under_review', decided_by = p_actor, decided_at = now(), updated_at = now()
       where status in ('pending', 'approved', 'payable')
         and payout_id is null
         and (marketer_id = p_marketer_id
              or (kind = 'marketer_recruitment' and recruit_marketer_id = p_marketer_id))
       returning id
    )
    select count(*) into v_held from held;
  end if;

  insert into referral_audit_log (city_id, actor, action, entity, entity_id, details, reason)
  values (
    v_marketer.city_id, p_actor,
    case when p_status = 'suspended' then 'suspend_marketer' else 'reinstate_marketer' end,
    'referral_marketers', p_marketer_id::text,
    jsonb_build_object('from_status', v_marketer.status, 'to_status', p_status, 'held_entries', v_held),
    v_reason
  );

  return jsonb_build_object('ok', true, 'changed', true, 'status', p_status, 'held', v_held);
end;
$$;

-- ----------------------------------------------------------------------------
-- ملخّصُ المسوّقِ للوحاتِه — نسخةُ `WR-45` معَ فصلَين:
--   - زياراتُ روابطِ استقطابِ المسوّقينَ (`target = 'marketer'`) لا تُخلطُ بزياراتِ
--     روابطِ السائقينَ والعملاء.
--   - `ledger` يبقى للمكافآتِ المباشرةِ وحدَها كما كان، ومكافأةُ الاستقطابِ في
--     `recruitment_ledger` مستقلّةً — لا خلطَ بينَ المكافأتَين.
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
  v_recruitment_ledger jsonb;
begin
  select coalesce(max(code), '') into v_code
    from referral_codes where marketer_id = p_marketer_id and status = 'active';

  select count(*), count(distinct visitor_hash)
    into v_visits, v_unique_visitors
    from referral_visits where code = v_code and target is distinct from 'marketer';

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
  where marketer_id = p_marketer_id and kind <> 'marketer_recruitment';

  select jsonb_build_object(
    'pending', coalesce(sum(amount) filter (where status = 'pending'), 0),
    'under_review', coalesce(sum(amount) filter (where status = 'under_review'), 0),
    'approved', coalesce(sum(amount) filter (where status in ('approved', 'payable')), 0),
    'paid', coalesce(sum(amount) filter (where status = 'paid'), 0),
    'reversed', coalesce(sum(amount) filter (where status = 'reversed'), 0),
    'rejected', coalesce(sum(amount) filter (where status = 'rejected'), 0),
    'currency', coalesce(max(currency), 'SAR')
  ) into v_recruitment_ledger
  from commission_ledger
  where marketer_id = p_marketer_id and kind = 'marketer_recruitment';

  return jsonb_build_object(
    'ok', true,
    'code', v_code,
    'visits', jsonb_build_object('total', v_visits, 'unique_visitors', v_unique_visitors,
      'without_registration', greatest(v_visits - v_registrations, 0)),
    'registrations', v_registrations,
    'drivers', coalesce(v_drivers, jsonb_build_object('total', 0, 'qualified', 0, 'in_progress', 0, 'no_completed_orders', 0, 'paid_subscribers', 0)),
    'customers', coalesce(v_customers, jsonb_build_object('total', 0, 'qualified', 0, 'in_progress', 0, 'no_completed_orders', 0)),
    'paid_drivers', v_paid_drivers,
    'ledger', v_ledger,
    'recruitment_ledger', v_recruitment_ledger
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- قسمُ «استقطب مسوّقين واربح» في لوحةِ الشريك: عدّاداتٌ وقائمةُ تقدّمٍ لكلِّ
--   مسوّقٍ مستقطَبٍ — الاسمُ الأوّلُ ورمزُ الشريكِ فقط، لا هاتفَ ولا بريدَ ولا
--   أرصدةَ المستقطَبِ الماليّة.
-- ----------------------------------------------------------------------------
create or replace function referral_marketer_recruitment_panel(
  p_marketer_id uuid,
  p_limit integer default 100,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code text;
  v_required integer;
  v_city uuid;
  v_opened bigint;
  v_items jsonb;
  v_stats jsonb;
  v_rewards jsonb;
begin
  select coalesce(max(code), ''), max(m.city_id::text)::uuid into v_code, v_city
    from referral_marketers m
    left join referral_codes c on c.marketer_id = m.id and c.status = 'active'
   where m.id = p_marketer_id;
  if v_city is null then
    return jsonb_build_object('ok', false, 'error', 'MARKETER_NOT_FOUND');
  end if;
  v_required := greatest(referral_setting(v_city, 'referral_recruit_required_qualified', 10)::int, 1);

  select count(distinct telegram_id) into v_opened
    from referral_visits
   where code = v_code and target = 'marketer' and telegram_id is not null;

  with rows as (
    select r.id, r.recruit_marketer_id, r.required_qualified, r.attributed_at,
           m.status as recruit_status, m.full_name,
           (select c.code from referral_codes c
             where c.marketer_id = m.id and c.status = 'active'
             order by c.created_at limit 1) as recruit_code,
           referral_recruit_qualified_counts(m.id) as counts,
           exists (select 1 from referral_attributions a
                    where a.marketer_id = m.id and a.status = 'active') as started,
           (select l.status::text from commission_ledger l
             where l.recruitment_id = r.id and l.kind = 'marketer_recruitment'
             order by (l.status = 'reversed'), l.created_at desc limit 1) as bonus_status
      from referral_marketer_recruitments r
      join referral_marketers m on m.id = r.recruit_marketer_id
     where r.recruiter_marketer_id = p_marketer_id and r.status = 'active'
  )
  select
    jsonb_build_object(
      'registered', count(*),
      'approved', count(*) filter (where recruit_status = 'active'),
      'started', count(*) filter (where started),
      'zero_qualified', count(*) filter (where (counts ->> 'total')::int = 0),
      'in_progress', count(*) filter (where (counts ->> 'total')::int between 1 and required_qualified - 1),
      'completed', count(*) filter (where (counts ->> 'total')::int >= required_qualified)
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'display_name', split_part(coalesce(nullif(btrim(x.full_name), ''), 'شريك'), ' ', 1),
        'partner_code', x.recruit_code,
        'qualified_drivers', (x.counts ->> 'drivers')::int,
        'qualified_customers', (x.counts ->> 'customers')::int,
        'qualified_total', (x.counts ->> 'total')::int,
        'required', x.required_qualified,
        'progress', case
          when (x.counts ->> 'total')::int >= x.required_qualified then 'completed'
          when (x.counts ->> 'total')::int > 0 then 'in_progress'
          else 'none' end,
        'recruit_active', x.recruit_status = 'active',
        'reward_status', x.bonus_status,
        'joined_at', x.attributed_at
      ) order by x.attributed_at desc)
      from (select * from rows order by attributed_at desc
             limit greatest(least(coalesce(p_limit, 100), 200), 1)
            offset greatest(coalesce(p_offset, 0), 0)) x
    ), jsonb_build_array())
  into v_stats, v_items
  from rows;

  select jsonb_build_object(
    'due_count', count(*) filter (where status in ('pending', 'under_review', 'approved', 'payable')),
    'due_amount', coalesce(sum(amount) filter (where status in ('pending', 'under_review', 'approved', 'payable')), 0),
    'paid_count', count(*) filter (where status = 'paid'),
    'paid_amount', coalesce(sum(amount) filter (where status = 'paid'), 0),
    'currency', 'SAR'
  ) into v_rewards
  from commission_ledger
  where marketer_id = p_marketer_id and kind = 'marketer_recruitment';

  return jsonb_build_object(
    'ok', true,
    'code', v_code,
    'required', v_required,
    'reward', referral_setting(v_city, 'referral_recruit_reward', 100),
    'opened', v_opened,
    'stats', v_stats,
    'rewards', v_rewards,
    'items', v_items
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- سحبُ التنفيذِ منَ الأدوارِ العامّةِ — الدوالُّ للبوّابةِ (service_role) وحدَها.
-- ----------------------------------------------------------------------------
revoke all on function referral_recruit_qualified_counts(uuid) from public, anon, authenticated;
revoke all on function referral_record_recruit_start(bigint,text,text) from public, anon, authenticated;
revoke all on function referral_bind_recruitment(uuid) from public, anon, authenticated;
revoke all on function referral_evaluate_recruitment(uuid,text) from public, anon, authenticated;
revoke all on function referral_record_completed_order(uuid) from public, anon, authenticated;
revoke all on function referral_ensure_driver_marketer(uuid) from public, anon, authenticated;
revoke all on function referral_register_independent_marketer(bigint,uuid,text,text,text) from public, anon, authenticated;
revoke all on function referral_reassign_attribution(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function referral_decide_commission(uuid,text,text,text) from public, anon, authenticated;
revoke all on function referral_reassign_recruitment(uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function referral_set_marketer_status(uuid,text,text,text) from public, anon, authenticated;
revoke all on function referral_marketer_summary(uuid) from public, anon, authenticated;
revoke all on function referral_marketer_recruitment_panel(uuid,integer,integer) from public, anon, authenticated;
