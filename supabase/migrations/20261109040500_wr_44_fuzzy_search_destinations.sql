-- migration-phase: expand
-- =============================================================================
-- الغرض: `WR-44` — `search_destinations` متسامحٌ مع طريقةِ الكتابةِ. نفسُ التوقيعِ ونفسُ
--   الأعمدةِ (فلا يتغيّرُ المحوِّلُ ولا العقدُ)، ورتبُ المطابقةِ صارت أربعاً:
--     0  بدايةُ كلمةٍ في المفتاحِ المُطبَّعِ أو المتسامحِ (الأقوى — تُبرَزُ في الشاشةِ).
--     1  احتواءٌ في المفتاحِ المُطبَّعِ، أو في المتسامحِ **بلا فراغاتٍ** («ابوبكر»/«ابو بكر»).
--     2  كلُّ كلماتِ السؤالِ موجودةٌ بأيِّ ترتيبٍ («فهد مستشفى»).
--     3  تشابهٌ تقريبيٌّ (`pg_trgm.word_similarity` ≥ 0.45) — الخطأُ الإملائيُّ («كرنيش»،
--        «الحمرا»، «النسيم»/«النسييم»). ولا يُفعَّلُ لسؤالٍ دونَ أربعةِ محارفَ: الثلاثيُّ
--        القصيرُ يُطابِقُ نصفَ الدليلِ ضجيجاً.
--   والبحثُ في الأماكنِ المحفوظةِ والأخيرةِ يأخذُ المفتاحَ المتسامحَ نفسَه.
--   والسؤالُ دونَ ثلاثةِ محارفَ («م»، «ال») يُطابِقُ بدايةَ الكلمةِ وحدَها في الدليلِ (أقصرُ ٢٠٠).
--   والترتيبُ داخلَ الرتبةِ: المحفوظُ ثمَّ الأخيرُ ثمَّ الدليلُ، ثمَّ الاسمُ المطابقُ تماماً، ثمَّ
--   المعالمُ الكبرى قبلَ الفروعِ، ثمَّ الشوارعُ، ثمَّ التشابهُ ثمَّ الأقصرُ.
-- الحالة: منفّذ فعلياً — البند `WR-44`. يستبدلُ نسخةَ `20261003000400` (نزعُ «حي/شارع/طريق»
--   من السؤالِ باقٍ كما هوَ).
-- مسترجَعة: `create or replace` بنفسِ التوقيعِ.
-- =============================================================================

create or replace function search_destinations(
  p_telegram_id bigint,
  p_query text,
  p_limit integer
) returns table (
  source     text,
  ref_id     uuid,
  kind       text,
  label_ar   text,
  label_en   text,
  lat        double precision,
  lng        double precision,
  match_rank integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q   text;
  v_lq  text;
  v_cq  text;
  v_tok text[];
  v_like text[];
  v_fuzzy boolean;
  v_short boolean;
  v_user uuid;
  v_city uuid;
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 25);
begin
  v_q := normalize_search_text(p_query);
  if v_q ~ '^(حي|شارع|طريق) .+' then
    v_q := regexp_replace(v_q, '^(حي|شارع|طريق) ', '');
  end if;
  if v_q = '' then
    return;
  end if;
  v_lq := loose_search_text(v_q);
  if v_lq = '' then
    v_lq := v_q;
  end if;
  v_cq := replace(v_lq, ' ', '');
  v_tok := string_to_array(v_lq, ' ');
  -- كلُّ كلمةٍ نمطُ احتواءٍ — «فهد مستشفى» تجدُ «مستشفى الملك فهد» (الرتبةُ 2).
  select array_agg('%' || t || '%') into v_like from unnest(v_tok) t where t <> '';
  v_fuzzy := char_length(v_cq) >= 4;
  v_short := char_length(v_cq) < 3;
  -- عتبةُ `<%` للمعاملةِ وحدَها: تُقرأُ في الفهرسِ ولا تتسرّبُ إلى اتصالٍ آخرَ.
  perform set_config('pg_trgm.word_similarity_threshold', '0.45', true);

  select u.id, u.city_id into v_user, v_city
    from users u
   where u.telegram_id = p_telegram_id;
  if v_user is null then
    return;
  end if;

  return query
  with saved as (
    select 'saved'::text as source, p.id as ref_id, p.kind,
           p.label as label_ar, p.label as label_en,
           st_y(p.point::geometry) as lat, st_x(p.point::geometry) as lng,
           loose_search_text(p.label) as lk, normalize_search_text(p.label) as nk
      from saved_places p
     where p.user_id = v_user
  ),
  recent as (
    select 'recent'::text as source, null::uuid as ref_id, null::text as kind,
           d.label as label_ar, d.label as label_en, d.lat, d.lng,
           loose_search_text(d.label) as lk, normalize_search_text(d.label) as nk
      from (
        select distinct on (normalize_search_text(o.dropoff_label))
               trim(o.dropoff_label)     as label,
               st_y(o.dropoff::geometry) as lat,
               st_x(o.dropoff::geometry) as lng,
               o.created_at
          from orders o
          join riders r on r.id = o.rider_id
         where r.user_id = v_user
           and o.dropoff is not null
           and coalesce(trim(o.dropoff_label), '') <> ''
         order by normalize_search_text(o.dropoff_label), o.created_at desc
      ) d
  ),
  personal as (
    select s.source, s.ref_id, s.kind, s.label_ar, s.label_en, s.lat, s.lng,
           case
             when word_start_match(s.nk, v_q) or word_start_match(s.lk, v_lq) then 0
             when s.nk like '%' || v_q || '%' or replace(s.lk, ' ', '') like '%' || v_cq || '%' then 1
             when not exists (select 1 from unnest(v_tok) t where position(t in s.lk) = 0) then 2
             when v_fuzzy and word_similarity(v_lq, s.lk) >= 0.45 then 3
             else null
           end as rank,
           word_similarity(v_lq, s.lk) as sim
      from (select * from saved union all select * from recent) s
  ),
  -- دليلُ المعالمِ: مدينةُ المستخدمِ وحدَها (كما كانَ). وكلُّ ذراعٍ من أذرعِ `or` مفهرسةٌ بفهرسِ
  -- ثلاثيّاتٍ (`search_key` · `loose_key` · المضغوط) فيختارُ المخطِّطُ `BitmapOr` لا مسحَ المدينة؛
  -- وذراعُ «كلِّ الكلمات» تبدأُ بالكلمةِ الأولى لأنَّ `like all` وحدَها لا تُفهرَس.
  candidates as (
    select l.id, l.kind, l.name_ar, l.name_en, l.point, l.search_key, l.loose_key
      from destination_landmarks l
     where not v_short
       and l.is_active
       and l.city_id = v_city
       and (
             l.search_key like '%' || v_q || '%'
          or replace(l.loose_key, ' ', '') like '%' || v_cq || '%'
          or (cardinality(v_like) > 1 and l.loose_key like v_like[1] and l.loose_key like all (v_like))
          or (v_fuzzy and v_lq <% l.loose_key)
       )
    union all
    -- السؤالُ دونَ ثلاثةِ محارفَ («م»، «ال»): لا ثلاثيّاتِ له تُفهرَس، واحتواؤه يطابقُ المدينةَ
    -- كلَّها (٣٠٠ مِلّي في الرياض). فبدايةُ الكلمةِ وحدَها، وأقصرُ ٢٠٠ اسمٍ — والقائمةُ عشرة.
    -- (`v_short` ثابتٌ في الاستدعاءِ: الذراعُ الأخرى مُرشَّحةٌ مرّةً واحدةً فلا تُنفَّذ.)
    (select l.id, l.kind, l.name_ar, l.name_en, l.point, l.search_key, l.loose_key
       from destination_landmarks l
      where v_short
        and l.is_active
        and l.city_id = v_city
        and (l.search_key like v_q || '%' or l.search_key like '% ' || v_q || '%')
      order by char_length(l.search_key)
      limit 200)
  ),
  landmarks as (
    select 'landmark'::text as source, c.id as ref_id, c.kind,
           c.name_ar as label_ar, c.name_en as label_en,
           st_y(c.point::geometry) as lat, st_x(c.point::geometry) as lng,
           case
             when word_start_match(c.search_key, v_q) or word_start_match(c.loose_key, v_lq) then 0
             when c.search_key like '%' || v_q || '%'
               or replace(c.loose_key, ' ', '') like '%' || v_cq || '%' then 1
             when not exists (select 1 from unnest(v_tok) t where position(t in c.loose_key) = 0) then 2
             else 3
           end as rank,
           word_similarity(v_lq, c.loose_key) as sim
      from candidates c
  ),
  merged as (
    select * from personal where personal.rank is not null
    union all
    select * from landmarks
  )
  select m.source, m.ref_id, m.kind, m.label_ar, m.label_en, m.lat, m.lng, m.rank as match_rank
    from merged m
   order by m.rank,
            case m.source when 'saved' then 0 when 'recent' then 1 else 2 end,
            -- الاسمُ نفسُه تماماً أوّلاً، ثمَّ المعالمُ الكبرى قبلَ الفروعِ والشوارعِ عندَ التعادل
            -- («قباء» ⇐ الحيُّ ومسجدُ قباء قبلَ متجرٍ اسمُه قباء)؛ والشوارعُ آخرُها.
            case
              when normalize_search_text(m.label_ar) = v_q and m.kind is distinct from 'street'
                   and coalesce(m.kind, '') not in ('shop', 'restaurant', 'cafe', 'fuel', 'bank', 'pharmacy', 'clinic', 'school')
                then 0
              when m.kind = 'street' and normalize_search_text(m.label_ar) = v_q then 1
              when m.kind = 'street' then 3
              when m.kind in ('shop', 'restaurant', 'cafe', 'fuel', 'bank', 'pharmacy', 'clinic', 'school') then 2
              else 1
            end,
            m.sim desc,
            char_length(m.label_ar),
            m.label_ar
   limit v_limit;
end;
$$;

revoke execute on function search_destinations(bigint, text, integer)
  from public, anon, authenticated;
