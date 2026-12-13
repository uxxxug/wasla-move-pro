-- migration-phase: switch
-- ============================================================================
-- الغرض: WR-90 — إنشاءُ الحجزِ تحتَ التزامنِ يُرجِعُ BOOKING_OVERLAP لا STORE_ERROR.
--
-- ## العيبُ المُثبَت
--   ثمانيةُ إنشاءاتٍ متداخلةٍ متوازيةٍ لنفسِ المورد (`tests/integration/booking-concurrency-db.test.ts`)
--   أخفقت ٥ مرّاتٍ من ٢٥ تشغيلًا محلّيًّا على PostgreSQL حقيقيّ: سجلُّ الخادمِ يُظهِرُ
--   «deadlock detected» متتابعًا كلَّ ثانية، و`pg_locks` يُظهِرُ backendَين ينتظرُ كلٌّ
--   منهما `transactionid` للمعاملةِ الفرعيّةِ للآخر (كتلةُ `begin … exception`).
--   فحصُ قيدِ EXCLUDE يقعُ بعدَ إدراجِ مدخلِ الفهرس، فيرى كلٌّ مدخلَ الآخرِ وينتظرُه.
--   لم يمرَّ حجزٌ مزدوجٌ قطّ — القيدُ صمد — لكنّ الخاسرَ يتلقّى 40P01 فيصيرُ STORE_ERROR.
--
-- ## الإصلاح
--   `create or replace` لـ`create_booking` بالتوقيعِ نفسِه، يضيفُ قفلًا استشاريًّا
--   على مستوى المعاملةِ مفتاحُه (المدينة، المورد) قبلَ قراءةِ مفتاحِ اللا-تكرار
--   والإدراج. الباقي منسوخٌ حرفًا من 20261215120000. القيدُ لا يُمَسّ.
--
-- ## الترتيب
--   الطابع 20261215130300 بعدَ أقصى طابعٍ قائم (20261215130200)؛ الطوابعُ تسلسليّةٌ
--   منذ WR-64 لا تواريخُ تقويم (`scripts/check-migration-order.ts`).
--
-- ## التراجع (code-only)
--   إعادةُ تعريفِ `create_booking` من 20261215120000 تُعيدُ السلوكَ السابق؛ لا بياناتَ تتغيّر.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/booking/postgres-booking-repository.ts`.
-- ============================================================================

create or replace function create_booking(
  p_city_id uuid,
  p_resource_ref text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_idempotency_key text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_booking bookings;
  v_existing bookings;
begin
  if p_resource_ref is null or length(btrim(p_resource_ref)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_RESOURCE');
  end if;
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_IDEMPOTENCY_KEY');
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    return jsonb_build_object('ok', false, 'error', 'INVALID_WINDOW');
  end if;

  -- تسلسلُ الإنشاءِ لكلِّ موردٍ بقفلِ معاملةٍ استشاريٍّ قبلَ أيِّ قراءةٍ أو إدراج.
  -- بلا هذا القفلِ تتزاحمُ إدراجاتٌ متداخلةٌ متوازيةٌ في فحصِ قيدِ EXCLUDE (GiST):
  -- كلٌّ منها أدرجَ مدخلَ فهرسِه ثمّ ينتظرُ الآخرَ، فيكتشفُ الخادمُ «deadlock detected»
  -- (40P01) ويُسقِطُ الخاسرينَ بخطأٍ لا يلتقطُه معالجُ `exclusion_violation`، فيصلُ
  -- المناديَ STORE_ERROR بدلَ BOOKING_OVERLAP، وتتتابعُ المهَلُ بثانيةٍ لكلِّ دورة.
  -- القفلُ يزيلُ الدورةَ لا الضمان: القيدُ باقٍ الحَكَمَ الوحيدَ للتداخل، والتصادمُ
  -- في التجزئةِ يُسلسِلُ موردَينِ بلا ضررٍ في الصحّة. ويُحرَّرُ بانتهاءِ المعاملة.
  perform pg_advisory_xact_lock(
    hashtextextended('wr90.booking:' || p_city_id::text || ':' || btrim(p_resource_ref), 0)
  );

  select * into v_existing from bookings where idempotency_key = btrim(p_idempotency_key);
  if found then
    if v_existing.city_id <> p_city_id
       or v_existing.resource_ref <> btrim(p_resource_ref)
       or v_existing.starts_at <> p_starts_at
       or v_existing.ends_at <> p_ends_at then
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
    end if;
    return jsonb_build_object(
      'ok', true,
      'created', false,
      'booking', booking_record_json(v_existing)
    );
  end if;

  if not exists (
    select 1
      from booking_availability_windows w
     where w.city_id = p_city_id
       and w.resource_ref = btrim(p_resource_ref)
       and w.starts_at <= p_starts_at
       and w.ends_at >= p_ends_at
  ) then
    return jsonb_build_object('ok', false, 'error', 'OUTSIDE_AVAILABILITY');
  end if;

  begin
    insert into bookings (city_id, resource_ref, starts_at, ends_at, idempotency_key)
    values (p_city_id, btrim(p_resource_ref), p_starts_at, p_ends_at, btrim(p_idempotency_key))
    returning * into v_booking;
  exception
    -- التداخلُ والتفريدُ قد يقعانِ معًا لطلبٍ مُكرَّرٍ متطابقٍ، وترتيبُ فحصِ
    -- القيدَينِ ليسَ عقدًا. فنسألُ عن المفتاحِ أوّلًا في الحالتَينِ: إن وُجدَ
    -- مطابقًا فهذا إعادةُ طلبٍ لا تداخل، ولا يُعادُ إلّا بعدَ أن يُثبِتَ المنتصرُ
    -- صفَّه (القراءةُ في READ COMMITTED تأخذُ لقطةً جديدةً بعدَ الانتظار).
    when exclusion_violation then
      select * into v_existing from bookings where idempotency_key = btrim(p_idempotency_key);
      if found then
        if v_existing.city_id <> p_city_id
           or v_existing.resource_ref <> btrim(p_resource_ref)
           or v_existing.starts_at <> p_starts_at
           or v_existing.ends_at <> p_ends_at then
          return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
        end if;
        return jsonb_build_object(
          'ok', true,
          'created', false,
          'booking', booking_record_json(v_existing)
        );
      end if;
      return jsonb_build_object('ok', false, 'error', 'BOOKING_OVERLAP');
    when unique_violation then
      select * into v_existing from bookings where idempotency_key = btrim(p_idempotency_key);
      if not found then
        return jsonb_build_object('ok', false, 'error', 'STORE_ERROR');
      end if;
      if v_existing.city_id <> p_city_id
         or v_existing.resource_ref <> btrim(p_resource_ref)
         or v_existing.starts_at <> p_starts_at
         or v_existing.ends_at <> p_ends_at then
        return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
      end if;
      return jsonb_build_object(
        'ok', true,
        'created', false,
        'booking', booking_record_json(v_existing)
      );
  end;

  return jsonb_build_object(
    'ok', true,
    'created', true,
    'booking', booking_record_json(v_booking)
  );
end;
$fn$;
revoke all on function create_booking(uuid, text, timestamptz, timestamptz, text)
  from public, anon, authenticated;
