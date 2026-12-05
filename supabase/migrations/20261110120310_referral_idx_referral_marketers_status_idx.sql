-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ حالةِ المسوّقِ — استعلاماتُ الإيقافِ والتنشيطِ.
-- التراجع: drop index concurrently if exists referral_marketers_status_idx;
-- ============================================================================
create index concurrently if not exists referral_marketers_status_idx on referral_marketers (status);
