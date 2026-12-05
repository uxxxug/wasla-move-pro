-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ حالةِ الدفترِ بالوقتِ — طوابيرُ مراجعةِ الإدارةِ.
-- التراجع: drop index concurrently if exists commission_ledger_status_idx;
-- ============================================================================
create index concurrently if not exists commission_ledger_status_idx on commission_ledger (status, created_at desc);
