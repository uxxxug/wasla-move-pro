-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ دفعاتِ المسوّقِ — سجلُّ الصرفِ.
-- التراجع: drop index concurrently if exists commission_payouts_marketer_idx;
-- ============================================================================
create index concurrently if not exists commission_payouts_marketer_idx on commission_payouts (marketer_id);
