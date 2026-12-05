-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ إحالاتِ المسوّقِ — لوحةُ إحصائياتِه.
-- التراجع: drop index concurrently if exists referral_attributions_marketer_idx;
-- ============================================================================
create index concurrently if not exists referral_attributions_marketer_idx on referral_attributions (marketer_id, status);
