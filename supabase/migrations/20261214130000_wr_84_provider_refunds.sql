-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-84 — استردادٌ حقيقيٌّ عبرَ API المزوّد (Tap · Moyasar) لدفعةِ اشتراكِ
--   السائق، بدلَ أن يكونَ `provider_refund` قيداً محلّيّاً يُقفلُ الصفَّ بينما يبقى
--   التحويلُ عندَ المزوّدِ يدويّاً (الفجوةُ التي كشفَها PR #50).
--
--   ١. جدولُ `provider_refunds`: محاولةُ استردادٍ واحدةٌ لكلِّ صفّ، بحالةٍ من ستٍّ
--      (requested · pending · succeeded · failed · canceled · expired)، ومفتاحِ
--      لا-تكرارٍ فريدٍ يُرسَلُ إلى المزوّد (Tap: `reference.idempotent`)، ومعرّفِ
--      الاستردادِ عندَ المزوّدِ فريداً لكلِّ مزوّد.
--   ٢. `request_provider_refund(...)` — يقفلُ صفَّ الدفعةِ `for update`، ويشترطُ
--      مديراً في مدينةِ الدفعة، ودفعةً `active` لها مرجعٌ عندَ مزوّدٍ حقيقيّ، ولا
--      استردادَ محلّيّاً سابقاً، ولا محاولةً حيّةً أخرى؛ ثمّ يُدرجُ `requested`.
--      المبلغُ كاملُ الدفعةِ وحدَه: الجزئيُّ مرفوضٌ كما في F8-06.
--   ٣. `record_provider_refund_outcome(...)` — يُسجِّلُ ما **قرأناه من خادمِ المزوّد**
--      (لا من حمولةِ ويبهوك): الحالةُ النهائيّةُ لا تتغيّر، والمبلغُ والعملةُ يُطابَقانِ
--      بالصفِّ المقفل، و`succeeded` يُنفِّذُ الأثرَ المحلّيَّ عبرَ
--      `refund_subscription_payment(..., 'provider_refund', ...)` القائمِ في المعاملةِ
--      نفسِها — فلا دفترَ ثانياً هنا (الدفترُ والتسويةُ ملكُ CORE: W-7 · DEP-CORE-002).
--   ٤. `refund_subscription_payment` يرفضُ أيَّ استردادٍ آخرَ (محفظةً أو يدويّاً)
--      ما دامت محاولةُ مزوّدٍ حيّةً للدفعةِ نفسِها: لا مالَ يُرَدُّ مرّتين.
--   ٥. دالّتا قراءةٍ للبوّابةِ والعامل: محاولاتُ دفعةٍ بمرجعِ المزوّد (للويبهوك)،
--      والمحاولاتُ المفتوحةُ القديمةُ في مدينة (للمراجعة).
--
-- الحالة: منفَّذ فعلياً — 2026-12-11.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/financial/provider-refund-adapters.ts` ·
--   `packages/application/financial/provider-refunds.ts`
-- الفهارس: `20261214130100` (محاولةٌ حيّةٌ واحدةٌ لكلِّ دفعة) و`20261214130200`
--   (المراجعة) بـ`concurrently` كلٌّ في ملفِّه.
--
-- ## التراجع (آمن)
--   1) شيفرةً: لا مسارَ يستدعي `request_provider_refund` إلا البابُ الإداريُّ؛
--      إطفاؤه يُبقي الويبهوكَ والمراجعةَ يحسمانِ ما بدأ.
--   2) مخطَّطاً: إعادةُ `refund_subscription_payment` من `20260917010000` حرفيّاً،
--      ثمّ drop function list_open_provider_refunds(uuid, integer, integer),
--      find_provider_refunds_by_transaction(text, text),
--      record_provider_refund_outcome(uuid, text, text, integer, text, text, text),
--      request_provider_refund(uuid, uuid, text, text, text, text);
--      ثمّ drop table provider_refunds (بعدَ تصديرِها: سجلٌّ ماليّ).
-- ============================================================================

create table if not exists provider_refunds (
  id                       uuid primary key default gen_random_uuid(),
  city_id                  uuid not null references cities(id),
  payment_transaction_id   uuid not null references payment_transactions(id),
  driver_id                uuid not null references drivers(id),
  provider                 text not null,
  provider_transaction_id  text not null,
  amount_minor             integer not null,
  currency                 text not null,
  status                   text not null default 'requested',
  idempotency_key          text not null,
  provider_refund_id       text,
  provider_status          text,
  reason_code              text not null,
  reason                   text not null,
  reference                text not null,
  actor_user_id            uuid not null references users(id),
  attempt                  integer not null,
  last_error               text,
  requested_at             timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  settled_at               timestamptz,
  constraint provider_refunds_provider_check check (provider in ('tap', 'moyasar')),
  constraint provider_refunds_amount_check check (amount_minor > 0),
  constraint provider_refunds_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint provider_refunds_status_check check (
    status in ('requested', 'pending', 'succeeded', 'failed', 'canceled', 'expired')
  ),
  constraint provider_refunds_reason_code_check check (
    reason_code in ('duplicate', 'fraudulent', 'requested_by_customer')
  ),
  constraint provider_refunds_reason_check check (length(btrim(reason)) between 1 and 500),
  constraint provider_refunds_reference_check check (length(btrim(reference)) between 1 and 200),
  constraint provider_refunds_idempotency_check check (length(idempotency_key) between 8 and 200),
  constraint provider_refunds_attempt_check check (attempt >= 1),
  constraint provider_refunds_last_error_check check (
    last_error is null or last_error ~ '^[A-Z0-9_]{1,80}$'
  ),
  -- الحالةُ النهائيّةُ تحملُ زمنَ حسمِها، والحيّةُ لا تحملُه.
  constraint provider_refunds_settled_check check (
    (status in ('requested', 'pending')) = (settled_at is null)
  ),
  constraint provider_refunds_idempotency_key unique (idempotency_key),
  constraint provider_refunds_provider_refund_key unique (provider, provider_refund_id),
  constraint provider_refunds_attempt_key unique (payment_transaction_id, attempt)
);

alter table provider_refunds enable row level security;
revoke all on table provider_refunds from public, anon, authenticated;
drop policy if exists provider_refunds_service_all on provider_refunds;
create policy provider_refunds_service_all on provider_refunds
  for all to service_role using (true) with check (true);

comment on table provider_refunds is
  'WR-84: محاولاتُ الاستردادِ عندَ المزوّد (Tap/Moyasar) لدفعاتِ الاشتراك. الحالةُ من خادمِ المزوّدِ لا من الويبهوك؛ النهائيّةُ لا تتغيّر؛ الأثرُ المحلّيُّ عبرَ refund_subscription_payment وحدَه.';

-- ── ٢) الطلب ──────────────────────────────────────────────────────────────────
create or replace function request_provider_refund(
  p_payment_id uuid,
  p_actor_user_id uuid,
  p_reason_code text,
  p_reason text,
  p_reference text,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment payment_transactions%rowtype;
  v_refund  provider_refunds%rowtype;
  v_attempt integer;
begin
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 200 then
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_KEY_INVALID');
  end if;

  -- القفلُ أوّلاً: طلبانِ متزامنانِ للدفعةِ نفسِها يتسلسلانِ هنا، فيرى الثاني صفَّ الأوّل.
  select * into v_payment from payment_transactions where id = p_payment_id for update;
  if not found or v_payment.purpose <> 'driver_subscription' then
    return jsonb_build_object('ok', false, 'error', 'SUBSCRIPTION_PAYMENT_NOT_FOUND');
  end if;

  -- إعادةُ الطلبِ بالمفتاحِ نفسِه تُعيدُ المحاولةَ نفسَها ولا تُنشئُ ثانية.
  select * into v_refund from provider_refunds where idempotency_key = p_idempotency_key;
  if found then
    if v_refund.payment_transaction_id <> p_payment_id then
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_KEY_REUSED');
    end if;
    return jsonb_build_object(
      'ok', true, 'already_exists', true, 'refund_id', v_refund.id, 'status', v_refund.status,
      'provider', v_refund.provider, 'provider_transaction_id', v_refund.provider_transaction_id,
      'provider_refund_id', v_refund.provider_refund_id, 'amount_minor', v_refund.amount_minor,
      'currency', v_refund.currency, 'reason_code', v_refund.reason_code, 'attempt', v_refund.attempt
    );
  end if;

  if not exists (
    select 1 from users where id = p_actor_user_id and city_id = v_payment.city_id and role = 'admin'
  ) then
    return jsonb_build_object('ok', false, 'error', 'ADMIN_ACTOR_REQUIRED');
  end if;
  if p_reason_code is null or p_reason_code not in ('duplicate', 'fraudulent', 'requested_by_customer') then
    return jsonb_build_object('ok', false, 'error', 'REFUND_REASON_CODE_INVALID');
  end if;
  if coalesce(length(btrim(p_reason)), 0) not between 1 and 500
     or coalesce(length(btrim(p_reference)), 0) not between 1 and 200 then
    return jsonb_build_object('ok', false, 'error', 'REFUND_DETAILS_INVALID');
  end if;
  if v_payment.provider not in ('tap', 'moyasar') then
    return jsonb_build_object('ok', false, 'error', 'PROVIDER_NOT_REFUND_CAPABLE', 'provider', v_payment.provider);
  end if;
  if v_payment.provider_transaction_id is null or btrim(v_payment.provider_transaction_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'PROVIDER_REFERENCE_MISSING');
  end if;
  if exists (select 1 from subscription_refunds where payment_transaction_id = p_payment_id) then
    return jsonb_build_object('ok', false, 'error', 'PAYMENT_ALREADY_REFUNDED');
  end if;
  select * into v_refund from provider_refunds
   where payment_transaction_id = p_payment_id and status in ('requested', 'pending', 'succeeded')
   order by attempt desc limit 1;
  if found then
    return jsonb_build_object(
      'ok', false, 'error', 'PROVIDER_REFUND_ALREADY_OPEN', 'refund_id', v_refund.id, 'status', v_refund.status
    );
  end if;
  if v_payment.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'PAYMENT_NOT_REFUNDABLE', 'status', v_payment.status);
  end if;

  select coalesce(max(attempt), 0) + 1 into v_attempt
    from provider_refunds where payment_transaction_id = p_payment_id;

  insert into provider_refunds (
    city_id, payment_transaction_id, driver_id, provider, provider_transaction_id,
    amount_minor, currency, status, idempotency_key, reason_code, reason, reference,
    actor_user_id, attempt
  ) values (
    v_payment.city_id, p_payment_id, v_payment.payer_driver_id, v_payment.provider,
    v_payment.provider_transaction_id, v_payment.amount_minor, upper(v_payment.currency),
    'requested', p_idempotency_key, p_reason_code, btrim(p_reason), btrim(p_reference),
    p_actor_user_id, v_attempt
  ) returning * into v_refund;

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (
    v_payment.city_id, p_actor_user_id, 'provider_refund.requested', 'payment_transaction', p_payment_id,
    jsonb_build_object(
      'refund_id', v_refund.id, 'provider', v_refund.provider, 'amount_minor', v_refund.amount_minor,
      'currency', v_refund.currency, 'reason_code', p_reason_code, 'reference', v_refund.reference,
      'attempt', v_attempt
    )
  );

  return jsonb_build_object(
    'ok', true, 'already_exists', false, 'refund_id', v_refund.id, 'status', v_refund.status,
    'provider', v_refund.provider, 'provider_transaction_id', v_refund.provider_transaction_id,
    'provider_refund_id', null, 'amount_minor', v_refund.amount_minor, 'currency', v_refund.currency,
    'reason_code', v_refund.reason_code, 'attempt', v_attempt
  );
end $$;

comment on function request_provider_refund(uuid, uuid, text, text, text, text) is
  'WR-84: يفتحُ محاولةَ استردادٍ عندَ المزوّدِ لدفعةِ اشتراكٍ كاملةٍ؛ مديرُ المدينةِ وحدَه، ومحاولةٌ حيّةٌ واحدةٌ لكلِّ دفعة، والمفتاحُ نفسُه يُعيدُ المحاولةَ نفسَها.';

revoke all on function request_provider_refund(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function request_provider_refund(uuid, uuid, text, text, text, text) to service_role;

-- ── ٣) الحسم ──────────────────────────────────────────────────────────────────
create or replace function record_provider_refund_outcome(
  p_refund_id uuid,
  p_status text,
  p_provider_refund_id text,
  p_provider_amount_minor integer,
  p_provider_currency text,
  p_provider_status text,
  p_error text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_refund  provider_refunds%rowtype;
  v_payment payment_transactions%rowtype;
  v_local   jsonb;
  v_error   text := nullif(btrim(coalesce(p_error, '')), '');
begin
  if p_status is null or p_status not in ('requested', 'pending', 'succeeded', 'failed', 'canceled', 'expired') then
    return jsonb_build_object('ok', false, 'error', 'REFUND_STATUS_INVALID');
  end if;
  if v_error is not null and v_error !~ '^[A-Z0-9_]{1,80}$' then
    v_error := 'PROVIDER_ERROR_UNCLASSIFIED';
  end if;

  select * into v_refund from provider_refunds where id = p_refund_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PROVIDER_REFUND_NOT_FOUND');
  end if;
  -- ترتيبُ الأقفالِ كما في الطلب: الدفعةُ ثمّ المحاولة، فلا تعانقَ مع request.
  select * into v_payment from payment_transactions where id = v_refund.payment_transaction_id for update;

  if p_provider_refund_id is not null and v_refund.provider_refund_id is not null
     and p_provider_refund_id <> v_refund.provider_refund_id then
    return jsonb_build_object('ok', false, 'error', 'PROVIDER_REFUND_ID_MISMATCH');
  end if;

  -- النهائيُّ لا يتغيّر: الحالةُ نفسُها تكرارٌ يُبتلَع، وغيرُها تعارضٌ يُعلَن ولا يُكتَب.
  if v_refund.status in ('succeeded', 'failed', 'canceled', 'expired') then
    if v_refund.status = p_status then
      return jsonb_build_object('ok', true, 'duplicate', true, 'refund_id', v_refund.id, 'status', v_refund.status);
    end if;
    insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
    values (
      v_refund.city_id, v_refund.actor_user_id, 'provider_refund.conflict', 'payment_transaction',
      v_refund.payment_transaction_id,
      jsonb_build_object('refund_id', v_refund.id, 'recorded', v_refund.status, 'reported', p_status,
        'provider_status', p_provider_status)
    );
    return jsonb_build_object('ok', false, 'error', 'PROVIDER_REFUND_ALREADY_FINAL', 'status', v_refund.status);
  end if;

  if p_status = 'requested' then
    -- لا جوابَ من المزوّدِ بعد (مهلةٌ أو عطلٌ عابر): يبقى الصفُّ حيّاً وتُسجَّلُ العلّة.
    update provider_refunds
       set last_error = v_error, provider_refund_id = coalesce(provider_refund_id, p_provider_refund_id),
           updated_at = now()
     where id = v_refund.id;
    return jsonb_build_object('ok', true, 'duplicate', false, 'refund_id', v_refund.id, 'status', 'requested');
  end if;

  if p_status = 'succeeded' and (
       p_provider_amount_minor is distinct from v_refund.amount_minor
       or upper(coalesce(p_provider_currency, '')) <> v_refund.currency
     ) then
    update provider_refunds set last_error = 'PROVIDER_REFUND_AMOUNT_MISMATCH', updated_at = now()
     where id = v_refund.id;
    insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
    values (
      v_refund.city_id, v_refund.actor_user_id, 'provider_refund.conflict', 'payment_transaction',
      v_refund.payment_transaction_id,
      jsonb_build_object('refund_id', v_refund.id, 'expected_minor', v_refund.amount_minor,
        'reported_minor', p_provider_amount_minor, 'reported_currency', p_provider_currency)
    );
    return jsonb_build_object('ok', false, 'error', 'PROVIDER_REFUND_AMOUNT_MISMATCH');
  end if;

  if p_status = 'pending' then
    if v_refund.status = 'pending' and v_refund.provider_refund_id is not distinct from
       coalesce(v_refund.provider_refund_id, p_provider_refund_id) then
      update provider_refunds set provider_status = p_provider_status, last_error = null, updated_at = now()
       where id = v_refund.id;
      return jsonb_build_object('ok', true, 'duplicate', true, 'refund_id', v_refund.id, 'status', 'pending');
    end if;
    update provider_refunds
       set status = 'pending', provider_refund_id = coalesce(provider_refund_id, p_provider_refund_id),
           provider_status = p_provider_status, last_error = null, updated_at = now()
     where id = v_refund.id;
    insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
    values (
      v_refund.city_id, v_refund.actor_user_id, 'provider_refund.pending', 'payment_transaction',
      v_refund.payment_transaction_id,
      jsonb_build_object('refund_id', v_refund.id, 'provider_refund_id',
        coalesce(v_refund.provider_refund_id, p_provider_refund_id), 'provider_status', p_provider_status)
    );
    return jsonb_build_object('ok', true, 'duplicate', false, 'refund_id', v_refund.id, 'status', 'pending');
  end if;

  update provider_refunds
     set status = p_status, provider_refund_id = coalesce(provider_refund_id, p_provider_refund_id),
         provider_status = p_provider_status, last_error = v_error, settled_at = now(), updated_at = now()
   where id = v_refund.id;

  if p_status = 'succeeded' then
    -- الأثرُ المحلّيُّ في المعاملةِ نفسِها وبالدالّةِ القائمةِ وحدَها: الصفُّ `refunded`
    -- وسجلُّ `subscription_refunds` وتدقيقُ `subscription_payment.refunded`.
    v_local := refund_subscription_payment(
      v_refund.payment_transaction_id, v_refund.amount_minor, 'provider_refund', v_refund.actor_user_id,
      v_refund.reason, 'provider_refund:' || v_refund.id::text
    );
    if coalesce((v_local ->> 'ok')::boolean, false) is not true
       or coalesce((v_local ->> 'already_refunded')::boolean, false) then
      -- المالُ خرجَ عندَ المزوّدِ والأثرُ المحلّيُّ لم يقع (أو وقعَ بغيرِ هذه المحاولة):
      -- يُحفَظُ النجاحُ كما هو ويُعلَنُ التعارضُ لمراجعةٍ بشريّة، ولا يُخترَعُ قيد.
      update provider_refunds set last_error = 'LOCAL_REFUND_NOT_APPLIED' where id = v_refund.id;
      insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
      values (
        v_refund.city_id, v_refund.actor_user_id, 'provider_refund.conflict', 'payment_transaction',
        v_refund.payment_transaction_id,
        jsonb_build_object('refund_id', v_refund.id, 'local', v_local)
      );
      return jsonb_build_object('ok', false, 'error', 'LOCAL_REFUND_NOT_APPLIED', 'refund_id', v_refund.id,
        'local', v_local);
    end if;
  end if;

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (
    v_refund.city_id, v_refund.actor_user_id, 'provider_refund.' || p_status, 'payment_transaction',
    v_refund.payment_transaction_id,
    jsonb_build_object('refund_id', v_refund.id, 'provider_refund_id',
      coalesce(v_refund.provider_refund_id, p_provider_refund_id), 'provider_status', p_provider_status,
      'error', v_error)
  );
  return jsonb_build_object('ok', true, 'duplicate', false, 'refund_id', v_refund.id, 'status', p_status,
    'local_refund_id', v_local ->> 'refund_id');
end $$;

comment on function record_provider_refund_outcome(uuid, text, text, integer, text, text, text) is
  'WR-84: يحسمُ محاولةَ الاستردادِ بما قُرئَ من خادمِ المزوّد؛ النهائيُّ ثابت، والنجاحُ يُطابَقُ مبلغاً وعملةً ثمّ يُنفَّذُ أثرُه بـrefund_subscription_payment في المعاملةِ نفسِها.';

revoke all on function record_provider_refund_outcome(uuid, text, text, integer, text, text, text) from public, anon, authenticated;
grant execute on function record_provider_refund_outcome(uuid, text, text, integer, text, text, text) to service_role;

-- ── ٤) لا استردادَ آخرَ فوقَ محاولةِ مزوّدٍ حيّة ───────────────────────────────
-- نصُّ `20260917010000` حرفيّاً، وزيادةُ سطرٍ واحدٍ بعدَ قفلِ الدفعة.
create or replace function refund_subscription_payment(p_payment_id uuid, p_amount_minor integer, p_destination text, p_actor_user_id uuid, p_reason text, p_reference text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_payment payment_transactions%rowtype; v_refund subscription_refunds%rowtype; v_driver drivers%rowtype; v_wallet subscription_wallets%rowtype; v_entry subscription_wallet_entries%rowtype;
begin
  select * into v_payment from payment_transactions where id=p_payment_id for update;
  if not found or v_payment.purpose <> 'driver_subscription' then return jsonb_build_object('ok',false,'error','SUBSCRIPTION_PAYMENT_NOT_FOUND'); end if;
  -- WR-84: محاولةُ مزوّدٍ حيّةٌ تحجزُ الدفعة؛ ائتمانُ محفظةٍ أو قيدٌ يدويٌّ فوقَها يردُّ المالَ مرّتين.
  if exists(select 1 from provider_refunds where payment_transaction_id=p_payment_id and status in ('requested','pending')) then return jsonb_build_object('ok',false,'error','PROVIDER_REFUND_IN_PROGRESS'); end if;
  select * into v_refund from subscription_refunds where payment_transaction_id=p_payment_id for update;
  if found then return jsonb_build_object('ok',true,'refund_id',v_refund.id,'already_refunded',true,'destination',v_refund.destination); end if;
  if v_payment.status <> 'active' then return jsonb_build_object('ok',false,'error','PAYMENT_NOT_REFUNDABLE'); end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor > v_payment.amount_minor then return jsonb_build_object('ok',false,'error','REFUND_AMOUNT_INVALID'); end if;
  if p_amount_minor <> v_payment.amount_minor then
    return jsonb_build_object('ok',false,'error','REFUND_PARTIAL_UNSUPPORTED',
      'paid_minor',v_payment.amount_minor,'requested_minor',p_amount_minor);
  end if;
  if p_destination not in ('wallet_credit','provider_refund') or coalesce(trim(p_reason),'')='' or coalesce(trim(p_reference),'')='' then return jsonb_build_object('ok',false,'error','REFUND_DETAILS_INVALID'); end if;
  select * into v_driver from drivers where id=v_payment.payer_driver_id for update;
  if p_actor_user_id is not null and not exists(select 1 from users where id=p_actor_user_id and city_id=v_payment.city_id and role='admin') then return jsonb_build_object('ok',false,'error','ADMIN_ACTOR_REQUIRED'); end if;
  if p_destination='wallet_credit' then
    perform create_subscription_wallet(v_payment.payer_driver_id);
    select * into v_wallet from subscription_wallets where driver_id=v_payment.payer_driver_id for update;
    if v_wallet.currency <> v_payment.currency then return jsonb_build_object('ok',false,'error','WALLET_CURRENCY_MISMATCH'); end if;
    insert into subscription_wallet_entries(city_id,wallet_id,driver_id,source_payment_id,entry_kind,direction,amount_minor,currency,idempotency_key,actor_user_id,reason,reference)
    values(v_payment.city_id,v_wallet.id,v_payment.payer_driver_id,p_payment_id,'subscription_refund','credit',p_amount_minor,v_payment.currency,'refund:'||p_payment_id::text,p_actor_user_id,p_reason,p_reference) returning * into v_entry;
  end if;
  insert into subscription_refunds(city_id,payment_transaction_id,driver_id,wallet_id,amount_minor,currency,destination,actor_user_id,reason,reference)
  values(v_payment.city_id,p_payment_id,v_payment.payer_driver_id,case when p_destination='wallet_credit' then v_wallet.id else null end,p_amount_minor,v_payment.currency,p_destination,p_actor_user_id,p_reason,p_reference) returning * into v_refund;
  update payment_transactions set status='refunded',updated_at=now() where id=p_payment_id;
  insert into audit_log(city_id,actor_user_id,action,entity_type,entity_id,payload) values(v_payment.city_id,coalesce(p_actor_user_id,v_driver.user_id),'subscription_payment.refunded','payment_transaction',p_payment_id,jsonb_build_object('refund_id',v_refund.id,'amount_minor',p_amount_minor,'destination',p_destination,'reference',p_reference));
  return jsonb_build_object('ok',true,'refund_id',v_refund.id,'wallet_id',case when p_destination='wallet_credit' then v_wallet.id else null end,'already_refunded',false);
end $$;

comment on function refund_subscription_payment(uuid, integer, text, uuid, text, text) is
  'استردادُ دفعةِ اشتراكٍ **كاملةً وحدَها** (F8-06)؛ ويُرفَضُ بـPROVIDER_REFUND_IN_PROGRESS ما دامت محاولةُ مزوّدٍ حيّةً للدفعة (WR-84).';

-- الصلاحيّاتُ باقيةٌ كما منحَتها `20260917010000`: `create or replace` لا يمسُّها.

-- ── ٥) القراءة ────────────────────────────────────────────────────────────────
create or replace function provider_refund_json(p_refund provider_refunds)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_refund.id, 'city_id', p_refund.city_id, 'payment_transaction_id', p_refund.payment_transaction_id,
    'provider', p_refund.provider, 'provider_transaction_id', p_refund.provider_transaction_id,
    'provider_refund_id', p_refund.provider_refund_id, 'amount_minor', p_refund.amount_minor,
    'currency', p_refund.currency, 'status', p_refund.status, 'idempotency_key', p_refund.idempotency_key,
    'reason_code', p_refund.reason_code, 'attempt', p_refund.attempt, 'last_error', p_refund.last_error,
    'requested_at', p_refund.requested_at, 'updated_at', p_refund.updated_at, 'settled_at', p_refund.settled_at
  )
$$;
revoke all on function provider_refund_json(provider_refunds) from public, anon, authenticated;
grant execute on function provider_refund_json(provider_refunds) to service_role;

create or replace function find_provider_refunds_by_transaction(p_provider text, p_provider_transaction_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('ok', true, 'refunds', coalesce(jsonb_agg(provider_refund_json(r) order by r.attempt desc), '[]'::jsonb))
    from provider_refunds r
   where r.provider = p_provider and r.provider_transaction_id = p_provider_transaction_id
$$;
revoke all on function find_provider_refunds_by_transaction(text, text) from public, anon, authenticated;
grant execute on function find_provider_refunds_by_transaction(text, text) to service_role;

create or replace function list_open_provider_refunds(p_city_id uuid, p_older_than_seconds integer, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('ok', true, 'refunds', coalesce(jsonb_agg(provider_refund_json(r) order by r.updated_at), '[]'::jsonb))
    from (
      select * from provider_refunds
       where city_id = p_city_id
         and status in ('requested', 'pending')
         and updated_at <= now() - make_interval(secs => greatest(p_older_than_seconds, 0))
       order by updated_at
       limit greatest(least(p_limit, 500), 0)
    ) r
$$;
revoke all on function list_open_provider_refunds(uuid, integer, integer) from public, anon, authenticated;
grant execute on function list_open_provider_refunds(uuid, integer, integer) to service_role;
