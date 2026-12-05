-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · جداولُ السائقِ — فحصُ التداخلِ ونظرتُه. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routines_driver_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists mobility_routines_driver_idx
  on mobility_routines (driver_user_id, status);
