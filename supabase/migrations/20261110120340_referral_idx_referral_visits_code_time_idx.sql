-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ زياراتِ الرمزِ بالوقتِ — عدُّ النقراتِ والمؤشّراتِ.
-- التراجع: drop index concurrently if exists referral_visits_code_time_idx;
-- ============================================================================
create index concurrently if not exists referral_visits_code_time_idx on referral_visits (code, created_at desc);
