-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-56 — «توثيقُ كلِّ السائقين المنتظرين» دفعةً واحدةً من صفحةِ السائقين
--   في لوحةِ الإدارة (طلبُ المالك 2026-11-21: «لو دخلَ السائقون فجأةً أوثّقُهم دفعةً واحدة»).
--
-- القرار:
--   - الدفعةُ تشملُ مَن حالتُه `pending` وحدَها («بانتظار التوثيق»). المرفوضُ والمعلَّقُ
--     قرارٌ سابقٌ من مسؤولٍ بسببٍ مكتوب (ADR 0302) فلا تنقضُه ضغطةٌ جماعيّة، والمحظورُ
--     حسابُه موقوفٌ فلا يُوثَّق.
--   - كلُّ سائقٍ يمرُّ بـ`admin_set_driver_verification` نفسِها: حارسُ الوثائق (F12-21)،
--     وسجلُّ التدقيقِ لكلِّ سائق، وبدءُ الشهرِ المجانيِّ تلقائيّاً (PD-040). فلا منطقَ
--     توثيقٍ ثانٍ يمكنُ أن ينحرف.
--   - الصفوفُ تُقفَلُ (`for update of d`) قبلَ الحلقة، فسائقٌ يُرفَضُ في اللحظةِ نفسِها
--     من تبويبٍ آخرَ لا يُوثَّقُ فوقَ الرفض. ومَن قُفلَ لدى غيرِها يُتخطّى (`skip locked`).
--   - حدُّ الدفعةِ 500 سائقٍ في الضغطة، والمتبقّي يُردُّ لتُكرَّرَ الضغطة.
--   - سطرُ تدقيقٍ جامعٌ `admin.drivers_bulk_verified` بالعدّادات.
--
-- التراجع: `drop function if exists admin_verify_pending_drivers(uuid, uuid);` — دالّةٌ
--   جديدةٌ لا يعتمدُ عليها غيرُ مسارِ اللوحةِ الجديد.
-- ============================================================================

create or replace function admin_verify_pending_drivers(
  p_actor_user_id uuid,
  p_city_id       uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor     users%rowtype;
  v_driver_id uuid;
  v_result    jsonb;
  v_verified  integer := 0;
  v_blocked   integer := 0;
  v_failed    integer := 0;
  v_remaining integer := 0;
  v_limit     constant integer := 500;
begin
  select * into v_actor from users where id = p_actor_user_id;
  if not found or v_actor.role <> 'admin' or v_actor.is_blocked then
    return jsonb_build_object('ok', false, 'error', 'NOT_ADMIN');
  end if;

  for v_driver_id in
    select d.id
      from drivers d
      join users u on u.id = d.user_id
     where d.verification_status = 'pending'
       and not u.is_blocked
       and (p_city_id is null or d.city_id = p_city_id)
     order by d.created_at, d.id
     limit v_limit
     for update of d skip locked
  loop
    v_result := admin_set_driver_verification(p_actor_user_id, v_driver_id, 'verified', null);
    if coalesce((v_result ->> 'ok')::boolean, false) then
      v_verified := v_verified + 1;
    elsif v_result ->> 'error' = 'INCOMPLETE_DOCUMENTS' then
      v_blocked := v_blocked + 1;
    else
      v_failed := v_failed + 1;
    end if;
  end loop;

  select count(*) into v_remaining
    from drivers d
    join users u on u.id = d.user_id
   where d.verification_status = 'pending'
     and not u.is_blocked
     and (p_city_id is null or d.city_id = p_city_id);

  insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id, payload)
  values (coalesce(p_city_id, v_actor.city_id), v_actor.id, 'admin.drivers_bulk_verified', 'driver', null,
          jsonb_build_object('verified', v_verified, 'incomplete_documents', v_blocked,
                             'failed', v_failed, 'remaining', v_remaining,
                             'city_id', p_city_id));

  return jsonb_build_object(
    'ok', true,
    'changed', v_verified > 0,
    'verified', v_verified,
    'incomplete_documents', v_blocked,
    'failed', v_failed,
    'remaining', v_remaining
  );
end;
$$;

comment on function admin_verify_pending_drivers(uuid, uuid) is
  'WR-56 — توثيقُ كلِّ السائقين بانتظارِ التوثيقِ (pending، غيرِ المحظورين) دفعةً واحدةً عبرَ admin_set_driver_verification لكلِّ سائق؛ حدُّ 500 في الاستدعاء ويُردُّ المتبقّي.';

revoke all on function admin_verify_pending_drivers(uuid, uuid)
  from public, anon, authenticated;
