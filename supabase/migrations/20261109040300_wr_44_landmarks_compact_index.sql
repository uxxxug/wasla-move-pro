-- migration-phase: index
-- `WR-44`: المفتاحُ المتسامحُ **بلا فراغاتٍ** — «ابوبكر» و«ابو بكر»، «ردسي» و«رد سي»،
-- «البحرالاحمر» و«البحر الاحمر». التعبيرُ عينُ ما يكتبُه `search_destinations` حرفاً.
create index concurrently if not exists destination_landmarks_compact_trgm_idx
  on destination_landmarks using gin ((replace(loose_key, ' ', '')) gin_trgm_ops)
  where is_active;
