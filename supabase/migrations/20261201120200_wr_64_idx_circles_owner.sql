-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-64 (ADR 0326) · دوائرُ المالكِ وعدُّها للحدِّ (20). طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists circles_owner_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists circles_owner_idx
  on circles (owner_user_id, created_at);
