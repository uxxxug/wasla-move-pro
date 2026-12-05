-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): قيدُ التفرّدِ: استحقاقُ تأهُّلٍ واحدٌ لكلِّ (إحالة، نوع) — لا مكافأةً مكرّرةً.
-- التراجع: drop index concurrently if exists commission_ledger_unique_qualification;
-- ============================================================================
create unique index concurrently if not exists commission_ledger_unique_qualification
  on commission_ledger (attribution_id, kind)
  where (kind in ('driver_qualification', 'customer_qualification'));
