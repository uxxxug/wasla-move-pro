-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ ختمِ التأهُّلِ — عدُّ المؤهّلينَ.
-- التراجع: drop index concurrently if exists referral_progress_qualified_idx;
-- ============================================================================
create index concurrently if not exists referral_progress_qualified_idx on referral_progress (qualified_at);
