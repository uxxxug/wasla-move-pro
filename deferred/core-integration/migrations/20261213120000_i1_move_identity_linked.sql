-- -----------------------------------------------------------------------------
-- migration-phase: contract
-- الغرض: `move.identity.linked` — الصادرُ الغائبُ. `ADR 0339` (CORE) المرحلة `I1`،
--   وقرارُنا `ADR-W09`. CORE عنده المستهلكُ كاملاً منذُ اليومِ (`src/app.ts` →
--   `consumeIdentityLinked`) ولا مُنتِجَ له: فلا إنسانَ يَعبرُ من MOVE إلى CORE
--   ومعَه رمزُ وصلةَ الذي أصدرَتْه MOVE.
--
-- الحالة: منفّذ فعلياً — 2026-12-05. يُطبَّقُ على قاعدةِ التكاملِ المؤجَّلةِ فقط،
--   ولا يُنقَلُ إلى `supabase/migrations` إلّا بقرارِ مالكٍ (ADR-W04).
--
-- ما فيه:
--   ١) توسيعُ قيدِ `event_type` في `move_event_outbox` ليُقبَلَ النوعُ الرابعُ —
--      والقيدُ كانَ يُرَدُّ عمداً: طابورٌ يقبلُ أيَّ نصٍّ لا يحرسُ شيئاً.
--   ٢) `enqueue_move_event` يُوسَّعُ بـ`p_entity_type` افتراضُه `'fulfillment'`،
--      فنداءاتُ المهمّةِ القائمةُ لا تتغيّرُ حرفاً، وربطُ الهويّةِ يُسمّي كيانَه.
--   ٣) `enqueue_move_identity_linked(...)` — **البابُ المختبَر**: لا يقرأُ جدولاً،
--      يستلمُ القيمَ ويحرسُها ثمَّ يُودِع. ولهذا يُقاسُ على قاعدةٍ فيها الطابورُ
--      وحدَه، ويُقاسُ معَه في القاعدةِ الكاملةِ عبرَ الدالّةِ التالية.
--   ٤) `link_wasla_identity_to_core(...)` — تقرأُ `users` و`wasla_identities`
--      وتُسلِّمُ إلى البابِ السابقِ. لا تُنفَّذُ هجرتُها هنا على قاعدةٍ بلا
--      الجدولَينِ، لكنّ جسمَ plpgsql لا يُحلُّ عندَ الإنشاءِ فلا تفشلُ الهجرة.
--
-- ما لا يفعله:
--   لا يُعيدُ كتابةَ `wasla_identities.core_identity_id` بردِّ CORE. ذاكَ يحتاجُ
--   حدثاً من CORE إلى MOVE (`core.identity.linked`) لا وجودَ له في عقدِه اليومَ،
--   وهوَ مسجَّلٌ كـ`R-13` لا كَمُنجَز.
-- -----------------------------------------------------------------------------

-- ── ١) النوعُ الرابعُ في القيد ───────────────────────────────────────────────
alter table move_event_outbox
  drop constraint if exists move_event_outbox_event_type_check;
-- `not valid`: لا تُمسحُ الصفوفُ القائمةُ تحتَ قفلٍ حاجزٍ. القيدُ يُفرَضُ على
-- الكتاباتِ الجديدةِ فوراً، ويُصادَقُ على القديمةِ بقفلٍ أخفَّ في
-- `20261213122000_i1_outbox_event_type_validate.sql`. والمُسنَدُ أوسعُ من القديمِ
-- فلا صفَّ قائمٌ يَنقُضُه — لكنَّ القاعدةَ آمرةٌ.
alter table move_event_outbox
  add constraint move_event_outbox_event_type_check
  check (
    event_type in (
      'move.job.accepted',
      'move.job.rejected',
      'move.job.completed',
      'move.identity.linked'
    )
  ) not valid;

comment on constraint move_event_outbox_event_type_check on move_event_outbox is
  'W-5 + I1: أربعةُ أنواعٍ مُعلَنةٍ فقط. النوعُ الخامسُ يُضافُ بقيدٍ يُعدَّلُ عمداً لا بنصٍّ حرٍّ.';

-- ── ٢) البابُ الواحدُ يتّسعُ لاسمِ الكيانِ (بلا كسرِ نداءٍ قائمٍ) ──────────────
-- الحذفُ قبلَ الإنشاءِ ليسَ تنظيفاً: `create or replace` بوسيطٍ سابعٍ **يُنشئ
-- دالّةً ثانيةً** لا يستبدلِ الأولى، فتصيرُ النداءاتُ الستّةُ غامضةً بينَهما
-- (`function ... is not unique`) — وتلكَ عطبٌ صامتٌ لا يظهرُ إلّا عندَ أوّلِ
-- قبولِ مهمّة. فالمسارُ الصحيحُ: تُحذَفُ الستّةُ ويبقى بابٌ واحدٌ بسبعةٍ وسيطاً
-- سابعُها له افتراض. (وقد وقعَ هذا فعلاً في هذه الجلسةِ: ٢٩ اختباراً مؤجَّلاً
-- فشلَت لثوانٍ حتى حُذِفَت القديمة.)
drop function if exists enqueue_move_event(text, text, jsonb, text, text, text);

create or replace function enqueue_move_event(
  p_event_type text,
  p_entity_id text,
  p_payload jsonb,
  p_correlation_id text,
  p_causation_id text,
  p_dedup_key text,
  p_entity_type text default 'fulfillment'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  insert into move_event_outbox (
    event_id, event_type, entity_type, entity_id, payload, correlation_id, causation_id, dedup_key
  ) values (
    gen_random_uuid(), p_event_type, p_entity_type, p_entity_id, p_payload, p_correlation_id,
    p_causation_id, p_dedup_key
  )
  on conflict (dedup_key) do nothing
  returning id into v_id;
  return v_id;
end $$;

comment on function enqueue_move_event(text, text, jsonb, text, text, text, text) is
  'I1: `p_entity_type` افتراضُه fulfillment — نداءاتُ المهمّةِ القائمةُ تُستدعى بالستّةِ كما هي.';

-- ── ٣) فحصُ الرمزِ بحرفه وقاعدتِه — مرآةُ `wasla_code_check_char` هنا ───────────
-- لماذا نسخةٌ ثانيةٌ هنا: دالّةُ الحرفِ تعيشُ في هجرةِ `WR-60` من مسارِ التطبيقِ،
-- وهذه الهجرةُ مؤجَّلةٌ تُطبَّقُ على قاعدةٍ لا تحملُ جدولَ `wasla_identities` ولا
-- توابعَه. فالخيارُ بينَ نسخةٍ محليّةٍ **مُقابَلةٍ بحاجز** ونسخةٍ غائبةٍ تُودِعُ
-- رمزاً بحرفِ تحقّقٍ خاطئٍ يموتُ عندَ CORE بعدَ ثمانِ محاولات. والنسخةُ المحليّةُ
-- يُقابِلُها `tests/unit/move-identity-linked.test.ts` بمتّجهاتِ
-- `wasla-code.vectors.json`، فالتطابُقُ مقيسٌ لا موعودٌ.
create or replace function i1_wasla_code_is_canonical(p_code text)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_body     text;
  v_given    text;
  v_factor   integer := 2;
  v_sum      integer := 0;
  v_cp       integer;
  v_addend   integer;
  v_expected text;
  i          integer;
begin
  if p_code is null
     or p_code !~ '^WSL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]$' then
    return false;
  end if;

  v_body  := replace(substr(p_code, 5), '-', '');  -- ثمانيةُ محارفَ + حرفُ التحقّق
  v_given := substr(v_body, 9, 1);

  for i in reverse 8..1 loop
    v_cp := strpos(v_alphabet, substr(v_body, i, 1)) - 1;
    if v_cp < 0 then
      return false;
    end if;
    v_addend := v_factor * v_cp;
    v_factor := case when v_factor = 2 then 1 else 2 end;
    v_addend := (v_addend / 32) + (v_addend % 32);
    v_sum := v_sum + v_addend;
  end loop;

  v_expected := substr(v_alphabet, ((32 - (v_sum % 32)) % 32) + 1, 1);
  return v_expected = v_given;
end $$;

comment on function i1_wasla_code_is_canonical(text) is
  'I1: شكلُ رمزِ وصلةَ وحرفُ تحقّقِه (Luhn mod 32) — مرآةُ wasla_code_check_char للقاعدةِ المؤجَّلةِ، مُقابَلةٌ بمتّجهاتٍ في اختبارِ الوحدة.';

-- ── ٤) بابُ ربطِ الهويّةِ — يحرسُ ثمَّ يُودِعُ، ولا يقرأُ جدولاً ─────────────────
create or replace function enqueue_move_identity_linked(
  p_legacy_id text,
  p_channel_type text,
  p_external_id text,
  p_display_name text,
  p_wasla_code text,
  p_correlation_id text,
  p_linked_at timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dedup text;
  v_row   uuid;
begin
  -- الحراسةُ هنا لا في CORE وحدَه: حدثٌ يُودَعُ لِيُرفَضَ عندَه يبقى صفّاً ميّتاً
  -- في طابورِنا بعدَ ثمانِ محاولات، ويُقرَأُ عطلاً في التسليمِ لا خطأً في الحمولة.
  if p_legacy_id is null or btrim(p_legacy_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'LEGACY_ID_REQUIRED');
  end if;
  if p_external_id is null or btrim(p_external_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'EXTERNAL_ID_REQUIRED');
  end if;
  if p_correlation_id is null or btrim(p_correlation_id) = '' then
    return jsonb_build_object('ok', false, 'error', 'CORRELATION_ID_REQUIRED');
  end if;
  -- مفرداتُ CORE لا مفرداتُنا: مُدقِّقُه يردُّ ما ليسَ فيها.
  if p_channel_type is null
     or p_channel_type not in ('telegram', 'phone', 'email', 'web', 'partner_api') then
    return jsonb_build_object('ok', false, 'error', 'UNKNOWN_CHANNEL', 'channel', p_channel_type);
  end if;
  -- الرمزُ إن وُجِدَ يُفحَصُ بقيدِه نفسِه (Crockford + Luhn) قبلَ أن يُشحَن؛
  -- وCORE يفحصُه ثانيةً — الفحصُ مرّتانِ لأنّ الرفضَ عندَنا رخيصٌ وعندَه صفٌّ ميّت.
  -- والفحصُ هنا **حرفُ التحقّقِ** كذلك لا شكلُه وحدَه: رمزٌ شكلُه صحيحٌ وحرفُه
  -- خاطئٌ يُرفَضُ عندَ CORE بـ`invalid`، ويبقى عندَنا صفّاً يُماتُ بعدَ ثمانٍ.
  if p_wasla_code is not null and not i1_wasla_code_is_canonical(p_wasla_code) then
    return jsonb_build_object('ok', false, 'error', 'NON_CANONICAL_WASLA_CODE', 'wasla_code', p_wasla_code);
  end if;

  -- مفتاحُ منعِ التكرارِ: ربطٌ واحدٌ لكلِّ إنسان.
  v_dedup := 'move.identity.linked:' || btrim(p_legacy_id);

  v_row := enqueue_move_event(
    'move.identity.linked',
    btrim(p_legacy_id),
    jsonb_build_object(
      'legacy_id',    btrim(p_legacy_id),
      'channel_type', p_channel_type,
      'external_id',  btrim(p_external_id),
      'display_name', p_display_name,
      'wasla_code',   p_wasla_code,
      'linked_at',    to_char(p_linked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    p_correlation_id,
    null,
    v_dedup,
    'identity'
  );

  return jsonb_build_object(
    'ok', true,
    'enqueued', v_row is not null,
    'outbox_id', v_row,
    'dedup_key', v_dedup
  );
end $$;

revoke all on function enqueue_move_identity_linked(text, text, text, text, text, text, timestamptz)
  from public, anon, authenticated;

comment on function enqueue_move_identity_linked(text, text, text, text, text, text, timestamptz) is
  'I1/ADR-W09: يُودِعُ move.identity.linked بعدَ حراسةِ القناةِ والرمزِ. لا يقرأُ جدولاً — القيمُ تُسلَّمُ إليه.';

-- ── ٥) دالّةُ الملءِ من الجدولَينِ الحقيقيَّينِ (قاعدةُ التطبيقِ الكاملة) ─────────
create or replace function link_wasla_identity_to_core(
  p_user_id uuid,
  p_channel_type text,
  p_external_id text,
  p_correlation_id text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code  text;
  v_name  text;
begin
  select wi.wasla_code, u.full_name
    into v_code, v_name
    from wasla_identities wi
    join users u on u.id = wi.user_id
   where wi.user_id = p_user_id;

  if not found then
    -- بلا رمزٍ لا ربطَ: الحدثُ يُبلِّغُ عن رمزٍ أصدرَتْه MOVE، فإن لم يُصدَرْ
    -- فلا شيءَ يُبلَّغُ عنه. والملءُ يُنادى `assign_wasla_identity` أوّلاً.
    return jsonb_build_object('ok', false, 'error', 'IDENTITY_NOT_ISSUED');
  end if;

  return enqueue_move_identity_linked(
    p_user_id::text, p_channel_type, p_external_id, v_name, v_code, p_correlation_id
  );
end $$;

revoke all on function link_wasla_identity_to_core(uuid, text, text, text)
  from public, anon, authenticated;

comment on function link_wasla_identity_to_core(uuid, text, text, text) is
  'I1/ADR-W09: يقرأُ رمزَ وصلةَ واسمَ الإنسانِ ويُودِعُ ربطَه بـCORE. لا يُصدِرُ رمزاً ولا يُغيِّرُه.';
