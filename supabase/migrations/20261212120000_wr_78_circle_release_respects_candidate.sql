-- migration-phase: switch
-- ============================================================================
-- الغرض: `WR-78` — تحريرُ أولويّةِ الدائرةِ (`WR-76`) لا يقعُ والطلبُ محجوزٌ لمرشَّحٍ حيّ (`WR-09`).
--
-- العيبُ المقيس (2026-12-03، نسخةٌ معزولةٌ مستعادةٌ من الإنتاج، `rider_choice_window_seconds = 30` في المدنِ الخمس):
--   سائقُ الدائرةِ يقبلُ ⇒ يصيرُ مرشَّحًا وعرضُه يبقى `pending` حتّى يقرّرَ الراكب. فإن رفضَ عرضَه بعدَها
--   (زرٌّ قديمٌ في البوت أو `POST /v1/driver/offers/:id/reject`) ورفضَ الباقون، رأت الدالّةُ كلَّ عروضِ الجولة 0
--   `rejected` فحرّرت الأولويّة، وفُتحت الجولة 1 والطلبُ ما زالَ محجوزًا، فيتلقّى سائقو السوقِ `ORDER_HELD`
--   حتّى ثلاثينَ ثانية. لا إسنادَ مزدوج (claim_ride وrider_decide_candidate يحرسانِه)، لكنّها حالةٌ متناقضة.
--
-- الإصلاحُ طبقتان: منفذُ الرفضِ لا يرفضُ عرضَ المرشَّحِ الحيّ (dispatch-adapters.ts)، وهذه الدالّةُ لا تحرّرُ
-- وللطلبِ مرشَّحٌ حيٌّ (دفاعٌ في العمق). وما عدا ذلك حرفيًّا كنسخةِ WR-76.
--
-- التراجع: إعادةُ تعريفِ الدالّةِ من `20261211120000_wr_76_circle_first_all_declined_handoff.sql` — بلا فقدِ بيانات.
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
     -- WR-78: الطلبُ المحجوزُ لمرشَّحٍ حيٍّ ينتظرُ قرارَ الراكب؛ لا سوقَ عامًّا قبله.
     and not (o.candidate_driver_id is not null and o.candidate_expires_at > now())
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
