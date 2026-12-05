-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ إثباتاتِ الطلباتِ للإحالةِ — منعُ التكرارِ وقراءةُ التقدُّمِ.
-- التراجع: drop index concurrently if exists referral_order_events_attribution_idx;
-- ============================================================================
create index concurrently if not exists referral_order_events_attribution_idx on referral_order_events (attribution_id);
