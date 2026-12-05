-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · طلبُ Move المربوطُ — تتابعُ `set null` من `orders`. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routine_days_move_order_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists mobility_routine_days_move_order_idx
  on mobility_routine_days (move_order_id) where move_order_id is not null;
