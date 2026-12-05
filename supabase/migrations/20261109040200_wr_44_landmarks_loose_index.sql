-- migration-phase: index
-- `WR-44`: فهرسُ ثلاثيّاتٍ على المفتاحِ المتسامحِ — يخدمُ `<%` (تشابهُ الكلمةِ للأخطاءِ
-- الإملائيّةِ) و`like '%…%'` معاً، فلا يصيرُ البحثُ مسحاً كاملاً لعشراتِ آلافِ الصفوفِ.
create index concurrently if not exists destination_landmarks_loose_trgm_idx
  on destination_landmarks using gin (loose_key gin_trgm_ops)
  where is_active;
