-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ دفترِ المسوّقِ بالحالةِ — لوحتُهُ الماليّةُ.
-- التراجع: drop index concurrently if exists commission_ledger_marketer_idx;
-- ============================================================================
create index concurrently if not exists commission_ledger_marketer_idx on commission_ledger (marketer_id, status);
