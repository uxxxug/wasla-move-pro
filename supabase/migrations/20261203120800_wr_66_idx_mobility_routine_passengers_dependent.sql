-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · تتابعُ حذفِ التابعِ المُدار. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routine_passengers_dependent_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists mobility_routine_passengers_dependent_idx
  on mobility_routine_passengers (dependent_id) where dependent_id is not null;
