-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ رموزِ المسوّقِ — جلبُ الرمزِ الفعّالِ لصاحبِه.
-- التراجع: drop index concurrently if exists referral_codes_marketer_idx;
-- ============================================================================
create index concurrently if not exists referral_codes_marketer_idx on referral_codes (marketer_id);
