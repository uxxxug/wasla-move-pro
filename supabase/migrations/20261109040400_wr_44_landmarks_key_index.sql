-- migration-phase: index
-- `WR-44`: فهرسُ ثلاثيّاتٍ على المفتاحِ المُطبَّعِ نفسِه (`search_key`) — الاحتواءُ
-- `like '%…%'` كانَ يمسحُ مدينةً كاملةً (٢٣ ألفَ صفٍّ في الرياض ≈ ١٣٠ مِلّي)، وبه وبفهرسَي
-- المفتاحِ المتسامحِ يصيرُ البحثُ `BitmapOr` على ثلاثةِ فهارسَ (أقلُّ من مِلّي واحدٍ مقيساً).
create index concurrently if not exists destination_landmarks_key_trgm_idx
  on destination_landmarks using gin (search_key gin_trgm_ops)
  where is_active;
