-- migration-phase: index
-- ============================================================================
-- `WR-48` — قراءةُ مكافآتِ الاستقطابِ بالمسوّقِ المستقطَبِ (التعليقُ والتصحيح).
-- التراجع: drop index concurrently if exists commission_ledger_recruit_marketer_idx;
-- ============================================================================

create index concurrently if not exists commission_ledger_recruit_marketer_idx
  on commission_ledger (recruit_marketer_id) where (recruit_marketer_id is not null);
