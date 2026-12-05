-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ مسوّقي المدينةِ — لوحاتُ الإدارةِ تُصفّي به.
-- التراجع: drop index concurrently if exists referral_marketers_city_idx;
-- ============================================================================
create index concurrently if not exists referral_marketers_city_idx on referral_marketers (city_id);
