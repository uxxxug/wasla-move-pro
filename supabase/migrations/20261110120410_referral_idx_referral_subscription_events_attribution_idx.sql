-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ أحداثِ اشتراكِ الإحالةِ — تصنيفُ المدفوعِ وعدُّ التجديداتِ.
-- التراجع: drop index concurrently if exists referral_subscription_events_attribution_idx;
-- ============================================================================
create index concurrently if not exists referral_subscription_events_attribution_idx
  on referral_subscription_events (attribution_id, created_at desc);
