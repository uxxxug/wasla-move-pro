-- migration-phase: expand
-- =============================================================================
-- الغرض: `WR-44` — بحثُ الأماكنِ لا يُعيقُ الراكبَ. ثلاثةُ توسيعاتٍ لدليلِ الوجهاتِ:
--   ١) أصنافٌ جديدةٌ: مطعمٌ، مقهى، محلٌّ، صيدليّةٌ، فندقٌ، حديقةٌ، شاطئٌ، شارعٌ، مدرسةٌ،
--      عيادةٌ، مصرفٌ، محطّةُ وقودٍ — كانت كلُّها «لا نتيجةَ» لأنَّ الدليلَ لا يعرفُها.
--   ٢) `alt_names`: أسماءٌ بديلةٌ يُبحَثُ بها ولا تُعرَضُ («البلد» لـ«جدة التاريخية»،
--      «Starbucks» لـ«ستاربكس»، الاسمُ القديمُ، العلامةُ التجاريّةُ).
--   ٣) `loose_key`: مفتاحٌ «متسامحٌ» فوقَ `normalize_search_text`: يُسقِطُ «ال» من أوّلِ
--      الكلمةِ، ويطوي «عبدال» إلى «عبد»، و«ظ» إلى «ض»، ويحذفُ الهمزةَ المفردةَ «ء».
--      فـ«مستشفى ملك فهد» و«المستشفى الملك فهد» و«مستشفي الملك فهد» مفتاحٌ واحدٌ،
--      و«عبد العزيز» و«عبدالعزيز» واحدٌ. والأخطاءُ الإملائيّةُ تُلتقَطُ بتشابهِ الثلاثيّاتِ
--      (`pg_trgm`) في `search_destinations` (هجرةُ `20261109040500`).
-- الحالة: منفّذ فعلياً — البند `WR-44`.
-- مسترجَعة: `if not exists` وحارسُ `do $$` واستبدالُ الدالّةِ.
-- =============================================================================

create extension if not exists pg_trgm;

alter table destination_landmarks
  add column if not exists alt_names text not null default '';

-- التسامحُ طبقةٌ فوقَ التطبيعِ لا بديلٌ عنه: `normalize_search_text` يبقى عقدَ الإبرازِ
-- في الشاشةِ (القاعدة 0.6)، وهذا مفتاحُ مطابقةٍ وحدَه لا يُعرَضُ.
create or replace function loose_search_text(p_input text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select btrim(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 ' ' || translate(normalize_search_text(p_input), 'ظء', 'ض') || ' ',
                 -- «عبدالله» و«عبد الله» و«عبد اللّه» مفتاحٌ واحدٌ.
                 'عبد ?ال', 'عبد', 'g'
               ),
               -- «ال» التعريفِ في أوّلِ الكلمةِ إن بقيَ بعدَها حرفانِ: «الروضه» ← «روضه».
               ' ال([^ ]{2,})', ' \1', 'g'
             ),
             ' +', ' ', 'g'
           )
         );
$$;

-- الإزالةُ ثمَّ الإضافةُ بالاسمِ نفسِه داخلَ حارسٍ (نمطُ `WR-34`/`WR-42`): القائمةُ مجموعةٌ
-- فائقةٌ تحوي القديمَ كلَّه فلا صفَّ قائمٌ يُرفَضُ، والتثبيتُ في `20261109040100`.
do $$
begin
  if exists (select 1 from pg_constraint
              where conrelid = 'destination_landmarks'::regclass
                and conname = 'destination_landmarks_kind_check') then
    alter table destination_landmarks drop constraint destination_landmarks_kind_check;
  end if;
  alter table destination_landmarks add constraint destination_landmarks_kind_check
    check (kind in (
      'airport', 'port', 'terminal', 'district', 'landmark',
      'mosque', 'university', 'hospital', 'mall', 'stadium',
      'restaurant', 'cafe', 'shop', 'pharmacy', 'hotel', 'park',
      'beach', 'street', 'school', 'clinic', 'bank', 'fuel'
    )) not valid;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'destination_landmarks'::regclass
                    and conname = 'destination_landmarks_alt_names_check') then
    alter table destination_landmarks add constraint destination_landmarks_alt_names_check
      check (length(alt_names) <= 300) not valid;
  end if;
end;
$$;

alter table destination_landmarks
  add column if not exists loose_key text generated always as (
    loose_search_text(name_ar || ' ' || name_en || ' ' || alt_names)
  ) stored;

-- دالّةُ تطبيعٍ داخليّةٌ يحسبُ بها العمودُ المولَّدُ ويقرؤها `search_destinations` بصلاحيّةِ
-- مالكِه — فلا تُنادى من `anon` ولا `authenticated` (سطحُ صلاحيّاتِ القاعدةِ، الطبقة ٢).
revoke all on function loose_search_text(text) from public, anon, authenticated;
