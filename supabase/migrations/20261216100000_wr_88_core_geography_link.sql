-- migration-phase: expand
-- ============================================================================
-- الغرض: WR-88 — ربطُ مدنِ Move Pro بمرجعِ الجغرافيا في CORE بدلَ أن يكونَ
--   جدولُ `cities` سجلًّا وطنيًّا مستقلًّا (التوجيه §9.3، `DEC-26` البابُ 3).
--
-- ## ما تفعلُه
--   ثلاثةُ أعمدةٍ قابلةٍ للفراغ على `cities`، بلا مساسٍ بـ`id` ولا `code` ولا أيِّ
--   مفتاحٍ أجنبيٍّ إليه (أكثرُ من أربعينَ جدولًا تُشيرُ إلى `cities(id)`):
--     • `core_country_code` — رمزُ الدولةِ في CORE (ISO 3166-1 alpha-2، مثل `SA`).
--     • `core_region_code`  — رمزُ المنطقةِ في CORE (ISO 3166-2، مثل `SA-01`)، وهوَ
--       `Region.code` في `core-v1` المُورَّدِ هنا، فالربطُ يُتحقَّقُ منه بالعقدِ القائمِ
--       بلا تغييرِ عقد.
--     • `core_city_code`    — رمزُ المدينةِ المستقرُّ في CORE (`city.city_code`، رمزُ
--       المصدرِ المرخَّص). **يبقى فارغًا**: CORE لم يستورد مدنًا مرخَّصةً بعدُ، و`core-v1`
--       لا ينشرُ `city_code` (قرارُ مالكٍ في `wasla-core/docs/geography-contract-decision.md`).
--   والربطُ برموزٍ مستقرّةٍ لا بمعرّفاتِ CORE (`uuid`) لأنّ المعرّفَ يختلفُ بينَ بيئاتٍ.
--
-- ## القيود (تُضافُ `not valid` ثمّ تُصادَقُ هنا: الأعمدةُ جديدةٌ فكلُّ صفٍّ قائمٍ يحقّقُها)
--   `cities_core_geography_link_check`: الدولةُ حرفانِ كبيران؛ المنطقةُ تتطلّبُ الدولةَ
--   وتبدأُ بها (`SA-…`)؛ رمزُ المدينةِ يتطلّبُ المنطقةَ ولا يكونُ فراغًا.
--
-- ## البذرُ (المدنُ الخمسُ القائمةُ وحدَها، بلا اختراعِ مدينة)
--   JED/MKK/TIF ⇒ منطقةُ مكّةَ المكرّمة `SA-02`، RUH ⇒ منطقةُ الرياض `SA-01`،
--   MED ⇒ منطقةُ المدينةِ المنوّرة `SA-03` (ISO 3166-2:SA، https://www.iso.org/obp/ui/#iso:code:3166:SA).
--   يُكتَبُ فقط حيثُ العمودُ فارغ، فإعادةُ التشغيلِ بلا أثرٍ ولا تكتبُ فوقَ ربطٍ عدَّله مشغِّل.
--
-- ## التراجع (code-only)
--   لا شيفرةَ تشغيلٍ تقرأُ الأعمدةَ إلّا فحصَ الربطِ؛ النسخةُ السابقةُ تتجاهلُها. إسقاطُها
--   (إن لزم) في طورِ `contract` لاحقٍ — ولا يمسُّ `id` ولا `code`.
--
-- الحالة: منفَّذ فعليًّا، 2026-12-13.
-- ينتمي إلى: supabase/migrations
-- يُستخدم من: `packages/domain/geo/core-geography-link.ts`، `tests/integration/core-geography-link-db.test.ts`.
-- ============================================================================

alter table cities add column if not exists core_country_code text;
alter table cities add column if not exists core_region_code text;
alter table cities add column if not exists core_city_code text;

do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.cities'::regclass
       and conname = 'cities_core_geography_link_check'
  ) then
    alter table cities
      add constraint cities_core_geography_link_check check (
        (core_country_code is null or core_country_code ~ '^[A-Z]{2}$')
        and (core_region_code is null or (
          core_country_code is not null
          and core_region_code ~ '^[A-Z]{2}-[0-9A-Z]{1,3}$'
          and left(core_region_code, 2) = core_country_code
        ))
        and (core_city_code is null or (
          core_region_code is not null and length(btrim(core_city_code)) > 0
        ))
      ) not valid;
  end if;
end
$do$;

alter table cities validate constraint cities_core_geography_link_check;

comment on column cities.core_country_code is
  'WR-88: رمزُ الدولةِ في مرجعِ CORE (ISO 3166-1 alpha-2). CORE مصدرُ الحقيقة؛ لا سجلَّ وطنيَّ هنا.';
comment on column cities.core_region_code is
  'WR-88: رمزُ المنطقةِ في CORE (ISO 3166-2، `Region.code` في core-v1).';
comment on column cities.core_city_code is
  'WR-88: رمزُ المدينةِ المستقرُّ في CORE (`city.city_code`). فارغٌ حتّى يستوردَ CORE مدنًا مرخَّصةً وينشرَ الرمز.';

update cities
   set core_country_code = 'SA'
 where code in ('JED', 'MKK', 'TIF', 'RUH', 'MED')
   and core_country_code is null;

update cities
   set core_region_code = case code
         when 'JED' then 'SA-02'
         when 'MKK' then 'SA-02'
         when 'TIF' then 'SA-02'
         when 'RUH' then 'SA-01'
         when 'MED' then 'SA-03'
       end
 where code in ('JED', 'MKK', 'TIF', 'RUH', 'MED')
   and core_country_code = 'SA'
   and core_region_code is null;
