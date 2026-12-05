-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · وليُّ الأمرِ وعدُّ توابعِه للحدِّ (10). طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists managed_dependents_guardian_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists managed_dependents_guardian_idx
  on managed_dependents (guardian_user_id, created_at);
