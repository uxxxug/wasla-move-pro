-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-89 (المرحلةُ ١ من `docs/wasla-pro/20-move-marketplace.md`) — كتالوجُ القدرة،
--   وربطُ الحجزِ (WR-90) به، وإعادةُ الحجزِ الذرّيّة.
--
-- ## أنواعٌ قابلةٌ للتوسّعِ بالبياناتِ لا بالمخطّط
--   `service_domains` (المجالاتُ الستّةُ المعتمدةُ في §٢) و`service_kinds` (سيّارة، شاحنة،
--   سطحة، درّاجة ناريّة، سبّاك…) جدولانِ لا `enum`. ولكلِّ نوعٍ `attribute_spec` يصفُ
--   سماتِه (عدد المقاعد، الحمولة بالكيلو، المُعدّة…) بلغةٍ صغيرةٍ مغلقة:
--     {"<key>": {"type": "integer", "min": 1, "max": 60, "required": true}}
--     {"<key>": {"type": "number",  "min": 0, "max": 40000}}
--     {"<key>": {"type": "boolean"}}
--     {"<key>": {"type": "enum_set", "values": ["lift", "refrigeration"]}}
--   فنوعٌ جديدٌ صفٌّ يُدرَجُ، وسمةٌ جديدةٌ مفتاحٌ في الصفّ — بلا هجرةٍ ولا نشر.
--   والكتالوجُ **لكلِّ مدينة** (القاعدة 0.4: كلُّ جدولٍ يحملُ `city_id`): المفتاحُ
--   `(city_id, code)` ويُزرَعُ لكلِّ مدينةٍ قائمةٍ كما تُزرَعُ `platform_settings`، فمدينةٌ
--   تُفعِّلُ نوعًا أو تُعطِّلُه وحدَها.
--   والتحقّقُ في القاعدةِ (`service_attributes_error`) لا في الواجهة، وتطابقُه نسخةُ
--   النطاقِ `packages/domain/catalog/attribute-spec.ts` باختبارِ تكافؤ.
--
-- ## العرضُ موردُ الحجز
--   `service_offerings.resource_ref` هوَ المفتاحُ الذي يحجزُ عليه قيدُ `bookings_no_overlap`
--   القائمُ (لا يُكرَّرُ القيد). و`book_offering` يرفضُ عرضًا غيرَ منشورٍ أو نوعًا معطَّلًا
--   أو غيرَ قابلٍ للحجز، ثمّ يُفوِّضُ `create_booking` نفسَها (التسلسلُ بالقفلِ الاستشاريِّ
--   ومفتاحُ اللا-تكرارِ ومنعُ التداخلِ كلُّها هناك) ويختمُ `offering_id`.
--
-- ## إعادةُ الحجز (`reschedule_booking`)
--   إلغاءُ القديمِ وإنشاءُ الجديدِ في معاملةٍ فرعيّةٍ واحدة: إن رُفضَ الجديدُ (تداخلٌ أو
--   خارجَ التوفّر) تراجعَ الإلغاءُ وبقيَ القديمُ كما كان. والجديدُ `requested` يحتاجُ
--   تأكيدَ المزوّدِ ثانيةً، ويحملُ `rebooked_from`.
--
-- ## ما لا تفعلُه هذه الهجرة
--   لا سعرَ ولا رسومَ (§2.1: لا قيمَ تجاريّةً بلا اعتمادِ المالك). لا نصَّ حرّاً من المزوّد
--   (العنوانُ من النوعِ والسمات) — النصُّ بيانةٌ شخصيّةٌ محتمَلةٌ تستوجبُ قسمَ تنزيل.
--   و`provider_ref` مرجعٌ معتمٌ غيرُ مربوطٍ بحسابٍ بعد (ربطُ الحساباتِ WR-87).
--
-- ## الترتيب
--   الطابعُ 20261215140000 بعدَ أقصى طابعٍ قائم (20261215130300)؛ الطوابعُ تسلسليّةٌ
--   منذ WR-64 (`scripts/check-migration-order.ts`).
--
-- ## التراجع (آمنٌ قبلَ أيِّ كتابةٍ حقيقيّة)
--   `drop function search_service_offerings, reschedule_booking, book_offering, add_offering_availability,
--   set_service_offering_status, create_service_offering, upsert_service_kind,
--   service_offering_json, service_attributes_error;` ثمّ حذفُ عمودَي `bookings`
--   (`offering_id`, `rebooked_from`) ثمّ `drop table service_offerings, service_kinds,
--   service_domains;` ثمّ `drop trigger cities_seed_service_catalog on cities;`
--   و`drop function cities_seed_service_catalog_after_insert, seed_service_catalog;`
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/infrastructure/catalog/postgres-catalog-repository.ts`.
-- ============================================================================

create table if not exists service_domains (
  city_id   uuid not null references cities(id) on delete cascade,
  code      text not null,
  label_ar  text not null,
  constraint service_domains_pkey primary key (city_id, code),
  constraint service_domains_code_valid check (code ~ '^[a-z][a-z0-9_]{1,63}$')
);
alter table service_domains enable row level security;
revoke all on table service_domains from public, anon, authenticated;
comment on table service_domains is
  'WR-89: مجالاتُ سوقِ Move (§٢ من 20-move-marketplace) — بياناتٌ مرجعيّةٌ قابلةٌ للتوسّع. KEEP / MOVE.';


create table if not exists service_kinds (
  city_id         uuid not null references cities(id) on delete cascade,
  code            text not null,
  domain_code     text not null,
  label_ar        text not null,
  attribute_spec  jsonb not null default '{}'::jsonb,
  bookable        boolean not null default true,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint service_kinds_pkey primary key (city_id, code),
  constraint service_kinds_domain_fk
    foreign key (city_id, domain_code) references service_domains(city_id, code) on delete cascade,
  constraint service_kinds_code_valid check (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint service_kinds_label_valid check (length(btrim(label_ar)) between 1 and 80),
  constraint service_kinds_spec_object check (jsonb_typeof(attribute_spec) = 'object')
);
alter table service_kinds enable row level security;
revoke all on table service_kinds from public, anon, authenticated;
comment on table service_kinds is
  'WR-89: أنواعُ المركباتِ والخدماتِ — صفٌّ لكلِّ نوعٍ وسماتُه في attribute_spec؛ نوعٌ جديدٌ بلا هجرة. KEEP / MOVE.';

-- لغةُ السماتِ: يُعيدُ رمزَ الخطأِ الأوّلَ أو `null` للصالح. ويُستعمَلُ لفحصِ المواصفةِ
-- نفسِها (`p_attrs` = null) ولفحصِ سماتِ عرضٍ مقابلَ مواصفةِ نوعِه.
create or replace function service_attributes_error(p_spec jsonb, p_attrs jsonb)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $fn$
declare
  v_key   text;
  v_rule  jsonb;
  v_type  text;
  v_val   jsonb;
  v_num   numeric;
  v_item  jsonb;
begin
  if p_spec is null or jsonb_typeof(p_spec) <> 'object' then
    return 'INVALID_ATTRIBUTE_SPEC';
  end if;
  for v_key, v_rule in select key, value from jsonb_each(p_spec) loop
    if v_key !~ '^[a-z][a-z0-9_]{0,39}$' or jsonb_typeof(v_rule) <> 'object' then
      return 'INVALID_ATTRIBUTE_SPEC';
    end if;
    v_type := v_rule ->> 'type';
    if v_type is null or v_type not in ('integer', 'number', 'boolean', 'enum_set') then
      return 'INVALID_ATTRIBUTE_SPEC';
    end if;
    if v_rule ? 'required' and jsonb_typeof(v_rule -> 'required') <> 'boolean' then
      return 'INVALID_ATTRIBUTE_SPEC';
    end if;
    if v_type in ('integer', 'number') then
      if (v_rule ? 'min' and jsonb_typeof(v_rule -> 'min') <> 'number')
         or (v_rule ? 'max' and jsonb_typeof(v_rule -> 'max') <> 'number')
         or (v_rule ? 'min' and v_rule ? 'max'
             and (v_rule ->> 'min')::numeric > (v_rule ->> 'max')::numeric) then
        return 'INVALID_ATTRIBUTE_SPEC';
      end if;
    end if;
    if v_type = 'enum_set' then
      if jsonb_typeof(v_rule -> 'values') is distinct from 'array'
         or jsonb_array_length(v_rule -> 'values') = 0 then
        return 'INVALID_ATTRIBUTE_SPEC';
      end if;
      for v_item in select value from jsonb_array_elements(v_rule -> 'values') loop
        if jsonb_typeof(v_item) <> 'string' or (v_item #>> '{}') !~ '^[a-z][a-z0-9_]{0,39}$' then
          return 'INVALID_ATTRIBUTE_SPEC';
        end if;
      end loop;
    end if;
  end loop;

  if p_attrs is null then
    return null;
  end if;
  if jsonb_typeof(p_attrs) <> 'object' then
    return 'INVALID_ATTRIBUTES';
  end if;
  -- مفتاحٌ غيرُ مُعرَّفٍ في النوعِ مرفوض: لا سماتٍ حرّةً تتسرّبُ إلى العرض.
  for v_key in select key from jsonb_each(p_attrs) loop
    if not (p_spec ? v_key) then
      return 'INVALID_ATTRIBUTES';
    end if;
  end loop;
  for v_key, v_rule in select key, value from jsonb_each(p_spec) loop
    v_type := v_rule ->> 'type';
    if not (p_attrs ? v_key) then
      if coalesce((v_rule ->> 'required')::boolean, false) then
        return 'INVALID_ATTRIBUTES';
      end if;
      continue;
    end if;
    v_val := p_attrs -> v_key;
    if v_type in ('integer', 'number') then
      if jsonb_typeof(v_val) <> 'number' then
        return 'INVALID_ATTRIBUTES';
      end if;
      v_num := (v_val #>> '{}')::numeric;
      if v_type = 'integer' and v_num <> trunc(v_num) then
        return 'INVALID_ATTRIBUTES';
      end if;
      if (v_rule ? 'min' and v_num < (v_rule ->> 'min')::numeric)
         or (v_rule ? 'max' and v_num > (v_rule ->> 'max')::numeric) then
        return 'INVALID_ATTRIBUTES';
      end if;
    elsif v_type = 'boolean' then
      if jsonb_typeof(v_val) <> 'boolean' then
        return 'INVALID_ATTRIBUTES';
      end if;
    elsif v_type = 'enum_set' then
      if jsonb_typeof(v_val) <> 'array' then
        return 'INVALID_ATTRIBUTES';
      end if;
      for v_item in select value from jsonb_array_elements(v_val) loop
        if jsonb_typeof(v_item) <> 'string' or not ((v_rule -> 'values') @> jsonb_build_array(v_item)) then
          return 'INVALID_ATTRIBUTES';
        end if;
      end loop;
      if (select count(*) from jsonb_array_elements(v_val))
         <> (select count(distinct value) from jsonb_array_elements(v_val)) then
        return 'INVALID_ATTRIBUTES';
      end if;
    end if;
  end loop;
  return null;
end;
$fn$;
revoke all on function service_attributes_error(jsonb, jsonb) from public, anon, authenticated;

-- البذرةُ دالّةٌ واحدة: للمدنِ القائمةِ الآن ولكلِّ مدينةٍ تُنشأُ لاحقًا بمُنبِّهٍ على `cities`
-- (كـ`cities_seed_settings`)، فلا مدينةَ بلا كتالوج. تصنيفُ منتجٍ لا قيمةٌ تجاريّة (لا سعرَ
-- ولا رسوم)؛ يُعدَّلُ ويُضافُ لكلِّ مدينةٍ بـ`upsert_service_kind`. `on delete cascade` للمجالاتِ
-- والأنواعِ وحدَها: عرضٌ قائمٌ يمنعُ حذفَ المدينة، ومدينةٌ بلا عروضٍ تُحذَفُ بكتالوجِها.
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
     '{"connector": {"type": "enum_set", "values": ["type2", "ccs2", "chademo"], "required": true}}', true)
   ) as k(code, domain_code, label_ar, attribute_spec, bookable)
  on conflict (city_id, code) do nothing;
end;
$seed$;

create or replace function cities_seed_service_catalog_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform seed_service_catalog(new.id);
  return null;
end $$;

revoke all on function seed_service_catalog(uuid) from public, anon, authenticated;
revoke all on function cities_seed_service_catalog_after_insert() from public, anon, authenticated;

drop trigger if exists cities_seed_service_catalog on cities;
create trigger cities_seed_service_catalog
  after insert on cities
  for each row execute function cities_seed_service_catalog_after_insert();

select seed_service_catalog(c.id) from cities c;

create table if not exists service_offerings (
  id            uuid primary key default gen_random_uuid(),
  city_id       uuid not null references cities(id),
  provider_ref  text not null,
  kind_code     text not null,
  attributes    jsonb not null default '{}'::jsonb,
  status        text not null default 'draft',
  resource_ref  text not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint service_offerings_kind_fk
    foreign key (city_id, kind_code) references service_kinds(city_id, code),
  constraint service_offerings_status_valid
    check (status in ('draft', 'published', 'paused', 'archived')),
  constraint service_offerings_provider_valid check (length(btrim(provider_ref)) between 1 and 200),
  constraint service_offerings_attributes_object check (jsonb_typeof(attributes) = 'object'),
  constraint service_offerings_resource_unique unique (city_id, resource_ref)
);
alter table service_offerings enable row level security;
revoke all on table service_offerings from public, anon, authenticated;
comment on table service_offerings is
  'WR-89: عرضُ قدرةٍ لمزوّدٍ (نوعٌ وسمات) هو موردُ الحجز؛ لا سعرَ ولا نصَّ حرّ. KEEP / MOVE.';

-- ربطُ الحجزِ بالعرضِ وبأصلِه عندَ إعادةِ الحجز. العمودانِ بلا قيدٍ في التوسيع، والمفتاحانِ
-- الأجنبيّانِ `not valid` ثمّ المصادقةُ في 20261215140100 (القاعدةُ ٢).
alter table bookings add column if not exists offering_id uuid;
alter table bookings add column if not exists rebooked_from uuid;

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'bookings'::regclass and conname = 'bookings_offering_fk') then
    alter table bookings
      add constraint bookings_offering_fk foreign key (offering_id)
      references service_offerings(id) not valid;
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'bookings'::regclass and conname = 'bookings_rebooked_from_fk') then
    alter table bookings
      add constraint bookings_rebooked_from_fk foreign key (rebooked_from)
      references bookings(id) not valid;
  end if;
end;
$$;

create or replace function service_offering_json(o service_offerings)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $fn$
  select jsonb_build_object(
    'id', o.id,
    'city_id', o.city_id,
    'provider_ref', o.provider_ref,
    'kind_code', o.kind_code,
    'attributes', o.attributes,
    'status', o.status,
    'resource_ref', o.resource_ref,
    'created_at', o.created_at,
    'updated_at', o.updated_at
  );
$fn$;
revoke all on function service_offering_json(service_offerings) from public, anon, authenticated;

create or replace function upsert_service_kind(
  p_city_id uuid,
  p_code text,
  p_domain_code text,
  p_label_ar text,
  p_attribute_spec jsonb,
  p_bookable boolean,
  p_is_active boolean
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_error text;
begin
  if p_code is null or p_code !~ '^[a-z][a-z0-9_]{1,63}$'
     or p_label_ar is null or length(btrim(p_label_ar)) not between 1 and 80
     or p_bookable is null or p_is_active is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if p_city_id is null or not exists (select 1 from cities where id = p_city_id) then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if not exists (select 1 from service_domains where city_id = p_city_id and code = p_domain_code) then
    return jsonb_build_object('ok', false, 'error', 'UNKNOWN_DOMAIN');
  end if;
  v_error := service_attributes_error(p_attribute_spec, null);
  if v_error is not null then
    return jsonb_build_object('ok', false, 'error', v_error);
  end if;
  insert into service_kinds (city_id, code, domain_code, label_ar, attribute_spec, bookable, is_active)
  values (p_city_id, p_code, p_domain_code, btrim(p_label_ar), p_attribute_spec, p_bookable, p_is_active)
  on conflict (city_id, code) do update
     set domain_code = excluded.domain_code,
         label_ar = excluded.label_ar,
         attribute_spec = excluded.attribute_spec,
         bookable = excluded.bookable,
         is_active = excluded.is_active,
         updated_at = now();
  return jsonb_build_object('ok', true, 'code', p_code);
end;
$fn$;
revoke all on function upsert_service_kind(uuid, text, text, text, jsonb, boolean, boolean)
  from public, anon, authenticated;

create or replace function create_service_offering(
  p_city_id uuid,
  p_provider_ref text,
  p_kind_code text,
  p_attributes jsonb
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_kind     service_kinds;
  v_error    text;
  v_offering service_offerings;
  v_id       uuid := gen_random_uuid();
begin
  if p_city_id is null or p_provider_ref is null
     or length(btrim(p_provider_ref)) not between 1 and 200 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if not exists (select 1 from cities where id = p_city_id) then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  select * into v_kind from service_kinds where city_id = p_city_id and code = p_kind_code;
  if not found or not v_kind.is_active then
    return jsonb_build_object('ok', false, 'error', 'UNKNOWN_KIND');
  end if;
  v_error := service_attributes_error(v_kind.attribute_spec, coalesce(p_attributes, '{}'::jsonb));
  if v_error is not null then
    return jsonb_build_object('ok', false, 'error', v_error);
  end if;
  insert into service_offerings (id, city_id, provider_ref, kind_code, attributes, resource_ref)
  values (v_id, p_city_id, btrim(p_provider_ref), p_kind_code,
          coalesce(p_attributes, '{}'::jsonb), 'offering:' || v_id::text)
  returning * into v_offering;
  return jsonb_build_object('ok', true, 'offering', service_offering_json(v_offering));
end;
$fn$;
revoke all on function create_service_offering(uuid, text, text, jsonb)
  from public, anon, authenticated;

-- انتقالاتُ حالةِ العرض: draft→published، published⇄paused، وأيُّ غيرِ مؤرشفٍ→archived (نهائيّة).
-- والنشرُ يُعيدُ فحصَ السماتِ مقابلَ مواصفةِ النوعِ **الحاليّة**: مواصفةٌ تغيّرت بعدَ الإنشاءِ
-- لا تُنشَرُ تحتَها سماتٌ لم تعُدْ صالحة.
create or replace function set_service_offering_status(
  p_offering_id uuid,
  p_provider_ref text,
  p_to text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_offering service_offerings;
  v_kind     service_kinds;
  v_error    text;
begin
  if p_to is null or p_to not in ('draft', 'published', 'paused', 'archived') then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_OFFERING_TRANSITION');
  end if;
  select * into v_offering from service_offerings where id = p_offering_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  if v_offering.provider_ref <> btrim(coalesce(p_provider_ref, '')) then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_PROVIDER_MISMATCH');
  end if;
  if v_offering.status = p_to then
    return jsonb_build_object('ok', true, 'changed', false,
                              'offering', service_offering_json(v_offering));
  end if;
  if not (
    (v_offering.status = 'draft' and p_to in ('published', 'archived'))
    or (v_offering.status = 'published' and p_to in ('paused', 'archived'))
    or (v_offering.status = 'paused' and p_to in ('published', 'archived'))
  ) then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_OFFERING_TRANSITION');
  end if;
  if p_to = 'published' then
    select * into v_kind from service_kinds
     where city_id = v_offering.city_id and code = v_offering.kind_code;
    if not v_kind.is_active then
      return jsonb_build_object('ok', false, 'error', 'KIND_INACTIVE');
    end if;
    v_error := service_attributes_error(v_kind.attribute_spec, v_offering.attributes);
    if v_error is not null then
      return jsonb_build_object('ok', false, 'error', v_error);
    end if;
  end if;
  update service_offerings set status = p_to, updated_at = now()
   where id = p_offering_id
  returning * into v_offering;
  return jsonb_build_object('ok', true, 'changed', true,
                            'offering', service_offering_json(v_offering));
end;
$fn$;
revoke all on function set_service_offering_status(uuid, text, text)
  from public, anon, authenticated;

create or replace function add_offering_availability(
  p_offering_id uuid,
  p_provider_ref text,
  p_starts_at timestamptz,
  p_ends_at timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_offering service_offerings;
begin
  select * into v_offering from service_offerings where id = p_offering_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  if v_offering.provider_ref <> btrim(coalesce(p_provider_ref, '')) then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_PROVIDER_MISMATCH');
  end if;
  if v_offering.status = 'archived' then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_BOOKABLE');
  end if;
  return add_booking_availability(v_offering.city_id, v_offering.resource_ref, p_starts_at, p_ends_at);
end;
$fn$;
revoke all on function add_offering_availability(uuid, text, timestamptz, timestamptz)
  from public, anon, authenticated;

create or replace function book_offering(
  p_offering_id uuid,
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
  v_offering service_offerings;
  v_kind     service_kinds;
  v_result   jsonb;
  v_booking  bookings;
begin
  -- `for share`: نشرٌ/إيقافٌ متزامنٌ ينتظرُ هذا الحجز، فلا يُحجَزُ عرضٌ أُوقِفَ في اللحظةِ نفسِها.
  select * into v_offering from service_offerings where id = p_offering_id for share;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_FOUND');
  end if;
  select * into v_kind from service_kinds
   where city_id = v_offering.city_id and code = v_offering.kind_code for share;
  if v_offering.status <> 'published' or not v_kind.is_active or not v_kind.bookable then
    return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_BOOKABLE');
  end if;

  v_result := create_booking(v_offering.city_id, v_offering.resource_ref,
                             p_starts_at, p_ends_at, p_idempotency_key);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return v_result;
  end if;

  select * into v_booking from bookings where id = (v_result #>> '{booking,id}')::uuid for update;
  if (v_result ->> 'created')::boolean then
    update bookings set offering_id = v_offering.id where id = v_booking.id
    returning * into v_booking;
  elsif v_booking.offering_id is distinct from v_offering.id then
    -- المفتاحُ نفسُه أُعيدَ لكن لحجزٍ خارجَ هذا العرض: ليسَ إعادةَ طلبٍ مطابقة.
    return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
  end if;
  return jsonb_build_object(
    'ok', true,
    'created', (v_result ->> 'created')::boolean,
    'booking', booking_record_json(v_booking) || jsonb_build_object(
      'offering_id', v_booking.offering_id, 'rebooked_from', v_booking.rebooked_from)
  );
end;
$fn$;
revoke all on function book_offering(uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;

create or replace function reschedule_booking(
  p_booking_id uuid,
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
  v_old     bookings;
  v_new     bookings;
  v_offering service_offerings;
  v_kind    service_kinds;
  v_result  jsonb;
  v_error   text;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_IDEMPOTENCY_KEY');
  end if;

  -- قفلُ صفِّ القديمِ أوّلًا يُسلسِلُ إعادتَي حجزٍ متزامنتَينِ للحجزِ نفسِه: الثانيةُ ترى
  -- بعدَ الانتظارِ ما أثبتَته الأولى (READ COMMITTED تأخذُ لقطةً جديدةً لكلِّ عبارة).
  select * into v_old from bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'BOOKING_NOT_FOUND');
  end if;

  -- إعادةُ طلبٍ مطابقة: المفتاحُ نفسُه أنتجَ إعادةَ حجزٍ لهذا الحجزِ نفسِه.
  select * into v_new from bookings where idempotency_key = btrim(p_idempotency_key);
  if found then
    if v_new.rebooked_from is distinct from p_booking_id
       or v_new.starts_at <> p_starts_at or v_new.ends_at <> p_ends_at then
      return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT');
    end if;
    return jsonb_build_object('ok', true, 'created', false,
      'booking', booking_record_json(v_new) || jsonb_build_object(
        'offering_id', v_new.offering_id, 'rebooked_from', v_new.rebooked_from));
  end if;

  if v_old.status not in ('requested', 'confirmed') then
    return jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION');
  end if;
  -- حجزُ عرضٍ لا يُعادُ إلى عرضٍ أُوقِفَ أو نوعٍ عُطِّل: الحكمُ نفسُه في `book_offering`.
  if v_old.offering_id is not null then
    select * into v_offering from service_offerings where id = v_old.offering_id for share;
    select * into v_kind from service_kinds
     where city_id = v_offering.city_id and code = v_offering.kind_code for share;
    if v_offering.status <> 'published' or not v_kind.is_active or not v_kind.bookable then
      return jsonb_build_object('ok', false, 'error', 'OFFERING_NOT_BOOKABLE');
    end if;
  end if;

  -- القفلُ نفسُه الذي يأخذُه `create_booking` (مفتاحُ المدينةِ والمورد) قبلَ الإلغاء، فلا
  -- يتسلّلُ إنشاءٌ متزامنٌ إلى الفترةِ المُحرَّرةِ بينَ الإلغاءِ والإنشاء.
  perform pg_advisory_xact_lock(
    hashtextextended('wr90.booking:' || v_old.city_id::text || ':' || v_old.resource_ref, 0)
  );

  begin
    update bookings set status = 'cancelled', updated_at = now() where id = v_old.id;
    v_result := create_booking(v_old.city_id, v_old.resource_ref,
                               p_starts_at, p_ends_at, p_idempotency_key);
    if not coalesce((v_result ->> 'ok')::boolean, false) then
      v_error := coalesce(v_result ->> 'error', 'STORE_ERROR');
      raise exception using errcode = 'WR901', message = v_error;
    end if;
    update bookings
       set rebooked_from = v_old.id, offering_id = v_old.offering_id
     where id = (v_result #>> '{booking,id}')::uuid
    returning * into v_new;
  exception
    when sqlstate 'WR901' then
      -- تراجعت المعاملةُ الفرعيّة: الإلغاءُ لم يقع، والقديمُ باقٍ كما كان.
      return jsonb_build_object('ok', false, 'error', v_error);
  end;

  return jsonb_build_object('ok', true, 'created', true,
    'booking', booking_record_json(v_new) || jsonb_build_object(
      'offering_id', v_new.offering_id, 'rebooked_from', v_new.rebooked_from),
    'previous', booking_record_json((select b from bookings b where b.id = v_old.id)));
end;
$fn$;
revoke all on function reschedule_booking(uuid, timestamptz, timestamptz, text)
  from public, anon, authenticated;

-- الاستكشاف (§5.4: مفتوحٌ للجميع): العروضُ المنشورةُ لأنواعٍ مفعَّلةٍ في مدينة، مُرشَّحةً
-- بالمجالِ أو بالنوع، مرتّبةً بالأحدث ثمّ بالمعرِّف (ترتيبٌ ثابتٌ للتصفّح بمؤشّر).
-- المؤشّرُ معرِّفُ آخرِ عنصرٍ وحدَه، ووقتُه يُقرأُ هنا بدقّةِ القاعدة (ميكروثانية) لا
-- بدقّةِ JavaScript (ميلّي)، فلا يُتخطّى عنصرٌ ولا يتكرّر. مؤشّرٌ مجهولٌ مرفوض.
-- لا تُعيدُ `provider_ref` — مرجعُ المزوّدِ ليسَ للعامّة.
create or replace function search_service_offerings(
  p_city_id uuid,
  p_domain_code text,
  p_kind_code text,
  p_after_id uuid,
  p_limit integer
) returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_items    jsonb;
  v_after_at timestamptz;
begin
  if p_city_id is null or p_limit is null or p_limit not between 1 and 100 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;
  if p_after_id is not null then
    select created_at into v_after_at from service_offerings
     where id = p_after_id and city_id = p_city_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
    end if;
  end if;
  select coalesce(jsonb_agg(item order by created_at desc, id desc), '[]'::jsonb)
    into v_items
    from (
      select o.id, o.created_at,
             jsonb_build_object(
               'id', o.id,
               'city_id', o.city_id,
               'kind_code', o.kind_code,
               'domain_code', k.domain_code,
               'label_ar', k.label_ar,
               'attributes', o.attributes,
               'bookable', k.bookable,
               'created_at', o.created_at
             ) as item
        from service_offerings o
        join service_kinds k on k.city_id = o.city_id and k.code = o.kind_code
       where o.city_id = p_city_id
         and o.status = 'published'
         and k.is_active
         and (p_domain_code is null or k.domain_code = p_domain_code)
         and (p_kind_code is null or o.kind_code = p_kind_code)
         and (p_after_id is null or (o.created_at, o.id) < (v_after_at, p_after_id))
       order by o.created_at desc, o.id desc
       limit p_limit
    ) page;
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$fn$;
revoke all on function search_service_offerings(uuid, text, text, uuid, integer)
  from public, anon, authenticated;
