-- migration-phase: expand
-- ============================================================================
-- الغرض: Discover في Move يغطّي الفئاتِ التي سمّاها المالك — سيّاراتٌ، ومركباتُ توصيل،
--   ودرّاجات، وشاحنات، وحافلات، ومعدّات، وخدماتٌ متخصّصة — للأفرادِ والمقدّمينَ والشركات.
--
-- ## المشكلةُ المقيسة
--   الكتالوجُ (WR-89 · `20261215140000_wr_89_service_catalog.sql`) جدولانِ لا `enum`، فلا
--   نموذجَ مركبةٍ واحدًا مُثبَّتٌ في المخطّط. لكنّ البذرةَ أحدَ عشرَ نوعًا فقط: لا حافلةَ
--   فوقَ «حافلة صغيرة» (≤30 مقعدًا)، ولا درّاجةَ هوائيّة، ولا مركبةَ توصيل، ولا معدّات،
--   ومجالُ `fleet` (النقل المؤسسيّ) **بلا نوعٍ واحد** — فلا يُنشَرُ فيه عرضٌ في أيِّ مدينة.
--
-- ## ما تفعلُه
--   ١) تُعيدُ تعريفَ `seed_service_catalog` بالأنواعِ الأحدَ عشرَ نفسِها (بلا تغيير) وسبعةٍ
--      جديدة: `bus` · `bicycle` · `delivery_van` · `heavy_equipment` (نوعُ الآلةِ سمةٌ
--      `enum_set` مطلوبة لا نوعٌ لكلِّ آلة) · `tire_service` · `mobile_car_wash` · `staff_shuttle`.
--   ٢) تُشغِّلُها على كلِّ مدينةٍ قائمة. `on conflict do nothing`: نوعٌ عدّلَه المشغِّلُ
--      بـ`upsert_service_kind` أو عطّلَه لا يُمَسّ، وإعادةُ التشغيلِ بلا أثر.
--   والمدينةُ الجديدةُ تُبذَرُ بالمُنبِّهِ القائمِ `cities_seed_service_catalog` الذي يُنادي
--   الدالّةَ نفسَها.
--
-- ## ما لا تفعلُه
--   لا سعرَ ولا رسوم (§2.1: لا قيمَ تجاريّةً بلا اعتمادِ المالك). لا جدولَ ولا عمودَ ولا
--   صلاحيّة جديدة. لا تمسُّ مسارَ سائقِ الرحلاتِ (`drivers.vehicle_type`) — ذاك خارجَ الكتالوج.
--
-- ## التراجع
--   إعادةُ تعريفِ الدالّةِ من `20261215140000_wr_89_service_catalog.sql`، ثمّ
--   `delete from service_kinds k where k.code in ('bus','bicycle','delivery_van',
--   'heavy_equipment','tire_service','mobile_car_wash','staff_shuttle')
--   and not exists (select 1 from service_offerings o where o.city_id = k.city_id and o.kind_code = k.code);`
--
-- الحالة: منفَّذ فعليًّا، 2026-12-19.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `cities_seed_service_catalog` (مُنبِّه) · `search_service_offerings` · `create_service_offering`.
-- ============================================================================

create or replace function seed_service_catalog(p_city uuid)
returns void
language plpgsql
security definer
set search_path = public
as $seed$
begin
  insert into service_domains (city_id, code, label_ar)
  select p_city, d.code, d.label_ar
    from (values
    ('people_mobility', 'تنقّل الأشخاص'),
    ('vehicle_assist', 'المركبات والمساعدة والسطحات'),
    ('cargo', 'البضائع والأحمال'),
    ('field_service', 'الخدمات الميدانيّة'),
    ('fleet', 'النقل المؤسسيّ والأساطيل'),
    ('vehicle_energy', 'خدمات المركبات والطاقة')
   ) as d(code, label_ar)
  on conflict (city_id, code) do nothing;

  insert into service_kinds (city_id, code, domain_code, label_ar, attribute_spec, bookable)
  select p_city, k.code, k.domain_code, k.label_ar, k.attribute_spec::jsonb, k.bookable
    from (values
    ('car', 'people_mobility', 'سيّارة',
     '{"seats": {"type": "integer", "min": 1, "max": 8, "required": true}}', true),
    ('van', 'people_mobility', 'حافلة صغيرة',
     '{"seats": {"type": "integer", "min": 1, "max": 30, "required": true}}', true),
    ('motorcycle', 'cargo', 'درّاجة ناريّة',
     '{"payload_kg": {"type": "number", "min": 1, "max": 200, "required": true}}', true),
    ('pickup_truck', 'cargo', 'شاحنة صغيرة (ونيت)',
     '{"payload_kg": {"type": "number", "min": 1, "max": 3000, "required": true},
       "equipment": {"type": "enum_set", "values": ["tarp", "straps"]}}', true),
    ('truck', 'cargo', 'شاحنة',
     '{"payload_kg": {"type": "number", "min": 1, "max": 40000, "required": true},
       "volume_m3": {"type": "number", "min": 0, "max": 120},
       "equipment": {"type": "enum_set", "values": ["lift", "refrigeration", "crane"]}}', true),
    ('flatbed', 'vehicle_assist', 'سطحة',
     '{"max_vehicle_kg": {"type": "number", "min": 1, "max": 20000, "required": true},
       "winch": {"type": "boolean"}}', true),
    ('battery_jumpstart', 'vehicle_assist', 'تشغيل بطارية', '{}', true),
    ('plumber', 'field_service', 'سبّاك', '{}', true),
    ('electrician', 'field_service', 'كهربائي', '{}', true),
    ('ac_maintenance', 'field_service', 'صيانة مكيّفات', '{}', true),
    ('ev_charging', 'vehicle_energy', 'شحن مركبة كهربائيّة',
     '{"connector": {"type": "enum_set", "values": ["type2", "ccs2", "chademo"], "required": true}}', true),
    -- توسعةُ Discover (2026-12-19): الفئاتُ التي سمّاها المالكُ ولم تكن مبذورة.
    ('bus', 'people_mobility', 'حافلة',
     '{"seats": {"type": "integer", "min": 1, "max": 80, "required": true},
       "equipment": {"type": "enum_set", "values": ["wheelchair_lift", "luggage_hold"]}}', true),
    ('bicycle', 'cargo', 'درّاجة هوائيّة',
     '{"payload_kg": {"type": "number", "min": 1, "max": 50, "required": true}}', true),
    ('delivery_van', 'cargo', 'مركبة توصيل (فان)',
     '{"payload_kg": {"type": "number", "min": 1, "max": 3500, "required": true},
       "volume_m3": {"type": "number", "min": 0, "max": 20},
       "equipment": {"type": "enum_set", "values": ["refrigeration", "shelving"]}}', true),
    ('heavy_equipment', 'vehicle_assist', 'معدّات ثقيلة',
     '{"equipment_type": {"type": "enum_set", "values": ["excavator", "loader", "forklift", "crane", "skid_steer"], "required": true},
       "operator_included": {"type": "boolean"}}', true),
    ('tire_service', 'vehicle_assist', 'إصلاح إطارات متنقّل', '{}', true),
    ('mobile_car_wash', 'vehicle_energy', 'غسيل سيّارات متنقّل', '{}', true),
    ('staff_shuttle', 'fleet', 'نقل موظّفين',
     '{"seats": {"type": "integer", "min": 1, "max": 80, "required": true}}', true)
   ) as k(code, domain_code, label_ar, attribute_spec, bookable)
  on conflict (city_id, code) do nothing;
end;
$seed$;

-- `create or replace` يُبقي صلاحيّاتِ الدالّةِ كما سحبَتها WR-89 (لا منحَ ولا سحبَ هنا).
select seed_service_catalog(c.id) from cities c;
