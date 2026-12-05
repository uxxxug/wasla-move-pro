-- migration-phase: index
-- ============================================================================
-- `WR-48` — قراءةُ مستقطَبي صاحبِ الدعوةِ في لوحتِه ولوحةِ الإدارة.
-- التراجع: drop index concurrently if exists referral_marketer_recruitments_recruiter_idx;
-- ============================================================================

create index concurrently if not exists referral_marketer_recruitments_recruiter_idx
  on referral_marketer_recruitments (recruiter_marketer_id, attributed_at desc);
