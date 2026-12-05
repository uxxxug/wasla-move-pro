-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): قيدُ التفرّدِ: عمولةُ اشتراكٍ واحدةٌ لكلِّ (إحالة، نوع، اشتراك) مهما تكرّرَ الدفعُ.
-- التراجع: drop index concurrently if exists commission_ledger_unique_subscription;
-- ============================================================================
create unique index concurrently if not exists commission_ledger_unique_subscription
  on commission_ledger (attribution_id, kind, subscription_id, created_at)
  where (kind in ('first_subscription', 'renewal') and subscription_id is not null);
