-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-55 · «عملائي»: قائمةُ السائقِ تُقرأُ بـ`driver_user_id`. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists direct_threads_driver_user_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists direct_threads_driver_user_idx
  on direct_threads (driver_user_id);
