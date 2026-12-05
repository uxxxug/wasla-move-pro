-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-62 (ADR 0325) — تدويرُ رمزِ QR لمعرّفِ وصلةَ بنداءٍ ذرّيٍّ واحد.
--   `rotate_wasla_qr_token(p_user_id)` تزيدُ `qr_token_version` وتختمُ `qr_rotated_at = now()`
--   في عبارةِ `update … returning` واحدةٍ وتُعيدُ الصفَّ المحدَّث. المعرّفُ العامُّ
--   (`wasla_code`) لا يتغيّر؛ كلُّ رمزٍ موقَّعٍ بإصدارٍ سابقٍ يُرفَضُ فورًا في
--   `POST /v1/network/resolve` لأنَّ التحقّقَ يقارنُ بالإصدارِ الحاليّ.
-- الحالة: منفَّذ فعلياً — 2026-11-30.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/identity/wasla-card-adapters.ts` (`WASLA_CARD_ROTATE_SQL`)
--   عبرَ `POST /v1/me/wasla-card/rotate`.
--
-- ## التزامن
--   `update` يأخذُ قفلَ الصفِّ، فنداءانِ متزامنانِ يتسلسلانِ: الثاني يقرأُ ما كتبَه الأوّلُ
--   ويزيدُ عليه — إصدارانِ متتاليانِ بلا فقدِ زيادة (مقيسٌ في
--   `tests/integration/wr-62-wasla-card.test.ts`).
--
-- ## الأمن
--   `security definer` بمسارِ `public, pg_temp` حرفًا، وكلُّ صلاحيّةٍ مسحوبةٌ من
--   `public, anon, authenticated`، والتنفيذُ لدورِ الخدمةِ وحدَه (البوّابة).
--
-- ## التوافق
--   دالّةٌ جديدةٌ وحدَها؛ لا عمودَ ولا قيدَ يتغيّر. الإصدارُ السابقُ من البوّابةِ لا يناديها.
--
-- ## التراجع (آمن)
--   `drop function if exists rotate_wasla_qr_token(uuid);` — بعدَ إعادةِ البوّابةِ السابقة.
-- ============================================================================

create or replace function rotate_wasla_qr_token(p_user_id uuid)
returns table (wasla_code text, qr_token_version integer, qr_rotated_at timestamptz)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user_id is null then
    raise exception 'WASLA_IDENTITY_INVALID_USER' using errcode = '22023';
  end if;

  return query
    update wasla_identities wi
       set qr_token_version = wi.qr_token_version + 1,
           qr_rotated_at    = now()
     where wi.user_id = p_user_id
    returning wi.wasla_code, wi.qr_token_version, wi.qr_rotated_at;
end;
$$;
revoke all on function rotate_wasla_qr_token(uuid) from public, anon, authenticated;
grant execute on function rotate_wasla_qr_token(uuid) to service_role;
