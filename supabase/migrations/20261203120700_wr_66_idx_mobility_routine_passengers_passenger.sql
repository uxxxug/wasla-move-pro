-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · ما يركبُه العضوُ — النظرةُ والمحوُ. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routine_passengers_passenger_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists mobility_routine_passengers_passenger_idx
  on mobility_routine_passengers (passenger_user_id) where passenger_user_id is not null;
