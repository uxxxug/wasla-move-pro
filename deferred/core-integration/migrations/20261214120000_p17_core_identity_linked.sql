-- -----------------------------------------------------------------------------
-- migration-phase: contract
-- الغرض: `P-1.7` — نصفُ العودةِ من ربطِ الهويّة: `core.identity.linked` v1 من
--   CORE إلى MOVE (قرارُ المالك D-2 = أ، 2026-12-06؛ ADR 0024 في wasla-core؛
--   ADR-W10 هنا). CORE يُصدِرُه في معاملةِ الربطِ نفسِها، وMOVE يملأُ به
--   `wasla_identities.core_identity_id`.
--
-- الحالة: منفّذ فعلياً — 2026-12-06. يُطبَّقُ على قاعدةِ التكاملِ المؤجَّلةِ فقط
--   (فوقَ هجراتِ التطبيق)، ولا يُنقَلُ إلى `supabase/migrations` إلّا بقرارِ
--   مالكٍ (ADR-W04).
--
-- ما فيه:
--   ١) `core_event_inbox.event_type` يقبلُ النوعَ الثالثَ `core.identity.linked`.
--   ٢) `apply_core_identity_linked(event_id)` — يُطبِّقُ الحدثَ الواردَ ذرّياً:
--      يملأُ `core_identity_id` **مرّةً واحدة**. القيمةُ نفسُها ثانيةً ⇒ لا أثر
--      (`duplicate`)؛ قيمةٌ مختلفةٌ ⇒ **يُرفَضُ ولا يُكتَبُ فوقَها** ويُقيَّدُ
--      السبب؛ رمزُ وصلةَ مختلفٌ ⇒ يُرفَض؛ مستخدمٌ غائبٌ أو ممحوٌّ ⇒ يُتجاهَلُ
--      بسبب؛ هويّةُ CORE هذه مملوكةٌ لمستخدمٍ آخرَ ⇒ يُرفَضُ (لا دمجَ صامتاً،
--      B-2). والترتيبُ لا يهمُّ: القيمةُ تُكتَبُ مرّةً ولا يُغيِّرُها حدثٌ لاحق.
--   ٣) `reconcile_core_identity_links(...)` — المصالحة: كلُّ مستخدمٍ **بدأَ**
--      ربطَه (له صفُّ `move.identity.linked` في الصادر) ولم يُملأ معرّفُه بعدَ
--      مهلةٍ، يُعادُ إيداعُ طلبِه بمفتاحِ منعِ تكرارٍ جديد
--      (`move.identity.linked:<legacy>:reconcile:<n>`)، فيُجيبُ CORE ثانيةً
--      بالمعرّفِ نفسِه (ADR 0024 §6). **لا ينشئُ ربطاً لمن لم يُثبِتْ قناتَه.**
--      ولا يُعيدُ طلباً ما زالَ في الطريقِ ولا طلباً ميّتاً (رفضٌ دائمٌ من CORE:
--      حالةُ مشغِّلٍ)، ويقفُ عندَ `p_max_requests` طلباً للمستخدمِ ويَعُدُّه `capped`.
--   ٤) فهرسٌ فريدٌ جزئيٌّ على `wasla_identities.core_identity_id`: هويّةُ CORE
--      الواحدةُ لا تُربَطُ بمستخدمَين.
--
-- ما لا يفعله: لا يُغيِّرُ رمزَ وصلةَ ولا يُصدِرُه، ولا يدمجُ مستخدمَين، ولا
--   يمسُّ قاعدةَ المنتج.
-- -----------------------------------------------------------------------------

-- ── ١) النوعُ الثالثُ في قيدِ الوارد ───────────────────────────────────────────
alter table core_event_inbox
  drop constraint if exists core_event_inbox_event_type_check;
-- `not valid` ثمَّ `validate` في ملفٍّ آخرَ: القيدُ يُفرَضُ على الجديدِ فوراً،
-- والقديمُ يُصادَقُ بقفلٍ أخفَّ (`20261214122000_p17_core_event_inbox_validate.sql`).
alter table core_event_inbox
  add constraint core_event_inbox_event_type_check
  check (
    event_type in (
      'core.fulfillment.created',
      'core.fulfillment.cancelled',
      'core.identity.linked'
    )
  ) not valid;

comment on constraint core_event_inbox_event_type_check on core_event_inbox is
  'W-5 + P-1.7: ثلاثةُ أنواعٍ مستهلَكةٍ فقط. الرابعُ يُضافُ بقيدٍ يُعدَّلُ عمداً.';

-- الفهرسُ الفريدُ الذي يجعلُ «هويّةُ CORE الواحدةُ لا تُربَطُ بمستخدمَين» قيداً لا
-- عادةً (B-2) انتقلَ إلى `20261214122500_p17_core_identity_id_unique_index.sql`
-- لأنّ `create index concurrently` لا تُقبَلُ داخلَ معاملةٍ فلا تُجمَعُ مع غيرِها (CAP-007).

-- ── ٢) تطبيقُ `core.identity.linked` ─────────────────────────────────────────
create or replace function apply_core_identity_linked(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event    core_event_inbox;
  v_payload  jsonb;
  v_identity uuid;
  v_user     uuid;
  v_row      wasla_identities;
  v_owner    uuid;
  v_now      timestamptz := now();
  v_note     text;
begin
  select * into v_event from core_event_inbox where event_id = p_event_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'EVENT_NOT_INGESTED');
  end if;
  if v_event.event_type <> 'core.identity.linked' then
    return jsonb_build_object('ok', false, 'error', 'EVENT_TYPE_MISMATCH', 'event_type', v_event.event_type);
  end if;
  -- حدثٌ طُبِّقَ قبلاً (إعادةُ تسليمٍ بالمعرّفِ نفسِه): حصيلتُه الأولى هيَ الجواب.
  if v_event.processed_at is not null then
    return jsonb_build_object('ok', true, 'applied', false, 'duplicate', true,
                              'outcome', v_event.outcome, 'note', v_event.outcome_note);
  end if;

  v_payload := v_event.payload;
  if (v_payload ->> 'identity_id') is null
     or (v_payload ->> 'legacy_id') is null
     or (v_payload ->> 'channel_type') is null
     or (v_payload ->> 'external_id') is null
     or not (v_payload ? 'wasla_code')
     or (v_payload ->> 'linked_at') is null then
    return jsonb_build_object('ok', false, 'error', 'PAYLOAD_FIELD_MISSING');
  end if;
  if (v_payload ->> 'identity_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'error', 'IDENTITY_ID_NOT_UUID');
  end if;
  v_identity := (v_payload ->> 'identity_id')::uuid;

  -- `legacy_id` هوَ `users.id` الذي أرسلناه في `move.identity.linked`. ما ليسَ
  -- معرّفاً منّا لا يُبحَثُ عنه: يُقيَّدُ ويُتجاهَل.
  if (v_payload ->> 'legacy_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_note := 'legacy_id ليسَ معرّفَ مستخدمٍ في MOVE — لا ربطَ يُكتَب';
  else
    v_user := (v_payload ->> 'legacy_id')::uuid;
    -- قفلٌ على هويّةِ CORE نفسِها: حدثانِ متزامنانِ لمستخدمَينِ بالمعرّفِ ذاتِه
    -- لا يكتبانِه كلاهما (لا دمجَ صامتاً، B-2).
    perform pg_advisory_xact_lock(hashtextextended('core_identity:' || v_identity::text, 0));
    select * into v_row from wasla_identities where user_id = v_user for update;
    if not found then
      v_note := 'لا هويّةَ وصلةَ لهذا المستخدمِ عندَ MOVE (غائبٌ أو ممحوّ) — لا ربطَ يُكتَب';
    elsif (v_payload ->> 'wasla_code') is distinct from v_row.wasla_code then
      v_note := 'رمزُ وصلةَ في جوابِ CORE يخالفُ رمزَ المستخدمِ عندَ MOVE — مرفوضٌ، لا يُكتَبُ فوقَ أيٍّ منهما';
    elsif v_row.core_identity_id is not null and v_row.core_identity_id <> v_identity then
      v_note := 'المستخدمُ مربوطٌ سلفاً بهويّةِ CORE أخرى — مرفوضٌ، لا يُستبدَلُ المعرّف';
    elsif v_row.core_identity_id = v_identity then
      update core_event_inbox
         set processed_at = v_now, outcome = 'applied',
             outcome_note = 'المعرّفُ مملوءٌ سلفاً بالقيمةِ نفسِها'
       where event_id = p_event_id;
      return jsonb_build_object('ok', true, 'applied', false, 'duplicate', true,
                                'user_id', v_user, 'core_identity_id', v_identity);
    else
      select user_id into v_owner from wasla_identities
       where core_identity_id = v_identity and user_id <> v_user
       limit 1;
      if found then
        v_note := 'هويّةُ CORE هذه مربوطةٌ بمستخدمٍ آخرَ عندَ MOVE — مرفوضٌ، لا دمجَ صامتاً (B-2)';
      else
        update wasla_identities set core_identity_id = v_identity where user_id = v_user;
        update core_event_inbox
           set processed_at = v_now, outcome = 'applied', outcome_note = null
         where event_id = p_event_id;
        return jsonb_build_object('ok', true, 'applied', true,
                                  'user_id', v_user, 'core_identity_id', v_identity);
      end if;
    end if;
  end if;

  update core_event_inbox
     set processed_at = v_now, outcome = 'ignored', outcome_note = v_note
   where event_id = p_event_id;
  return jsonb_build_object('ok', true, 'applied', false, 'reason', v_note);
end $$;

revoke execute on function apply_core_identity_linked(uuid) from public, anon, authenticated;
grant execute on function apply_core_identity_linked(uuid) to service_role;

comment on function apply_core_identity_linked(uuid) is
  'P-1.7/ADR-W10: يملأُ wasla_identities.core_identity_id مرّةً من core.identity.linked. لا يُكتَبُ فوقَ قيمةٍ، ولا رمزٌ مخالف، ولا دمج.';

-- ── ٣) المصالحة: من بدأَ ربطَه ولم يُملأ معرّفُه ────────────────────────────────
create or replace function reconcile_core_identity_links(
  p_correlation_id text,
  p_older_than interval default interval '15 minutes',
  p_limit integer default 100,
  p_max_requests integer default 6
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec      record;
  v_count    integer := 0;
  v_seen     integer := 0;
  v_n        integer;
  v_result   jsonb;
  v_dedup    text;
  v_capped   integer := 0;
begin
  if p_correlation_id is null or btrim(p_correlation_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'CORRELATION_ID_REQUIRED');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    return jsonb_build_object('ok', false, 'error', 'LIMIT_OUT_OF_RANGE');
  end if;

  for v_rec in
    -- آخرُ طلبٍ لكلِّ مستخدمٍ لم يُملأ معرّفُه. «بدأَ ربطَه» = له صفٌّ في الصادر:
    -- فلا ينشأُ ربطٌ هنا لمن لم يُثبِتْ قناتَه قطّ.
    select distinct on (o.entity_id)
           o.entity_id as legacy_id, o.payload, o.created_at, o.delivered_at, o.dead_at
      from move_event_outbox o
      join wasla_identities wi on wi.user_id::text = o.entity_id
     where o.event_type = 'move.identity.linked'
       and wi.core_identity_id is null
     order by o.entity_id, o.created_at desc
  loop
    exit when v_count >= p_limit;
    v_seen := v_seen + 1;
    -- طلبٌ ما زالَ في الطريقِ لا يُضاعَف. وطلبٌ ميّتٌ رفضَه CORE رفضاً دائماً
    -- (409: رمزٌ أو قناةٌ لغيرِه) لا تُصلِحُه إعادة — حالةُ مشغِّلٍ لا حلقة.
    -- وطلبٌ سُلِّمَ حديثاً يُمهَلُ ليجيبَ CORE.
    continue when v_rec.delivered_at is null;
    continue when v_rec.delivered_at > now() - p_older_than;

    select count(*) into v_n from move_event_outbox
     where event_type = 'move.identity.linked' and entity_id = v_rec.legacy_id;
    -- حدٌّ للطلبات: CORE يُجيبُ كلَّ طلبٍ مُسلَّم، فطلباتٌ كثيرةٌ بلا جوابٍ تعني
    -- عطلاً في طريقِ العودةِ يُقرأُ في الصادرِ، لا يُخفى بطلباتٍ أخرى.
    if v_n >= p_max_requests then
      v_capped := v_capped + 1;
      continue;
    end if;
    v_dedup := 'move.identity.linked:' || v_rec.legacy_id || ':reconcile:' || v_n;

    -- الحمولةُ تُبنى من الصفِّ الحيِّ لا من الطلبِ القديم: رمزٌ واسمٌ كما هما الآن.
    v_result := link_wasla_identity_to_core_keyed(
      v_rec.legacy_id::uuid,
      v_rec.payload ->> 'channel_type',
      v_rec.payload ->> 'external_id',
      p_correlation_id,
      v_dedup
    );
    if (v_result ->> 'ok')::boolean and (v_result ->> 'enqueued')::boolean then
      v_count := v_count + 1;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'examined', v_seen, 'reenqueued', v_count, 'capped', v_capped);
end $$;

-- الملءُ بمفتاحٍ مُسمّى — مرآةُ `link_wasla_identity_to_core` لكنّ مفتاحَ منعِ
-- التكرارِ يُمرَّرُ، فتُودِعُ المصالحةُ طلباً جديداً ولا يبتلعُه مفتاحُ الطلبِ الأوّل.
create or replace function link_wasla_identity_to_core_keyed(
  p_user_id uuid,
  p_channel_type text,
  p_external_id text,
  p_correlation_id text,
  p_dedup_key text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_name text;
  v_row  uuid;
begin
  select wi.wasla_code, u.full_name into v_code, v_name
    from wasla_identities wi join users u on u.id = wi.user_id
   where wi.user_id = p_user_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'IDENTITY_NOT_ISSUED');
  end if;
  if p_channel_type is null
     or p_channel_type not in ('telegram', 'phone', 'email', 'web', 'partner_api')
     or p_external_id is null or btrim(p_external_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'CHANNEL_INVALID');
  end if;
  if not i1_wasla_code_is_canonical(v_code) then
    return jsonb_build_object('ok', false, 'error', 'NON_CANONICAL_WASLA_CODE');
  end if;

  v_row := enqueue_move_event(
    'move.identity.linked',
    p_user_id::text,
    jsonb_build_object(
      'legacy_id',    p_user_id::text,
      'channel_type', p_channel_type,
      'external_id',  btrim(p_external_id),
      'display_name', v_name,
      'wasla_code',   v_code,
      'linked_at',    to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    p_correlation_id,
    null,
    p_dedup_key,
    'identity'
  );
  return jsonb_build_object('ok', true, 'enqueued', v_row is not null, 'dedup_key', p_dedup_key);
end $$;

revoke all on function link_wasla_identity_to_core_keyed(uuid, text, text, text, text)
  from public, anon, authenticated;
revoke all on function reconcile_core_identity_links(text, interval, integer, integer)
  from public, anon, authenticated;
grant execute on function reconcile_core_identity_links(text, interval, integer, integer) to service_role;

comment on function reconcile_core_identity_links(text, interval, integer, integer) is
  'P-1.7/ADR-W10: يُعيدُ طلبَ الربطِ لمن بدأَه ولم يُملأ core_identity_id بعدَ مهلة؛ CORE يُجيبُ بالمعرّفِ نفسِه. لا ينشئُ ربطاً جديداً.';
