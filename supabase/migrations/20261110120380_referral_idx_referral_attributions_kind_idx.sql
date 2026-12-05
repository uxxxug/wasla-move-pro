-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ نوعِ الإحالةِ وحالتِها — تصنيفُ السائقينَ والعملاءِ.
-- التراجع: drop index concurrently if exists referral_attributions_kind_idx;
-- ============================================================================
create index concurrently if not exists referral_attributions_kind_idx on referral_attributions (kind, status);
