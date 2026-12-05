-- migration-phase: index
-- ============================================================================
-- `WR-48` — قيدُ التفرّدِ الماليُّ: مكافأةُ استقطابٍ واحدةٌ حيّةٌ لكلِّ علاقةٍ — الثانيةُ ترتطمُ بالقيدِ مهما تكرّرَ الحدثُ أو تزامن (المعكوسةُ تاريخٌ لا يمنعُ).
-- التراجع: drop index concurrently if exists commission_ledger_unique_recruitment;
-- ============================================================================

create unique index concurrently if not exists commission_ledger_unique_recruitment
  on commission_ledger (recruitment_id)
  where (kind = 'marketer_recruitment' and status <> 'reversed');
