-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ زياراتِ هويةِ تيليجرامِ — بحثُ الإسنادِ First-Touch.
-- التراجع: drop index concurrently if exists referral_visits_telegram_idx;
-- ============================================================================
create index concurrently if not exists referral_visits_telegram_idx on referral_visits (telegram_id, created_at desc);
