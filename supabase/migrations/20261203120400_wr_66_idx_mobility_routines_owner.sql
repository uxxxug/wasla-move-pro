-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · جداولُ المالكِ وعدُّها للحدِّ (10). طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routines_owner_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists mobility_routines_owner_idx
  on mobility_routines (owner_user_id, status);
