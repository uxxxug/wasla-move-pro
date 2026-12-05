-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): قيدُ الإثباتِ —
-- حدثٌ واحدٌ لكلِّ (إسنادٍ، طلبٍ). الطلبُ الواحدُ لا يُعَدُّ مرتينِ لنفسِ
-- الإسنادِ، وقد يُحتسبُ للطرفينِ (عميلٍ وسائقٍ) لأنّ لكلٍّ إسناداً مستقلّاً.
-- التراجع: drop index concurrently if exists referral_order_events_attr_order_uq;
-- ============================================================================

create unique index concurrently if not exists referral_order_events_attr_order_uq
  on referral_order_events (attribution_id, order_id);
