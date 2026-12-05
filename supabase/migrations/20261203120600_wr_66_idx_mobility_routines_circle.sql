-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · إنهاءُ جداولِ الدائرةِ عندَ خروجِ عضو. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routines_circle_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists mobility_routines_circle_idx
  on mobility_routines (circle_id);
