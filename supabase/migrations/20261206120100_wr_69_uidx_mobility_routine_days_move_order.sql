-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-69 (ADR 0331) · طلبُ Move الواحدُ لا يُربَطُ بيومينِ — الحاجزُ الأخيرُ تحتَ فحصِ `mobility_command`
-- حينَ يتسابقُ يومانِ مختلفانِ على الطلبِ نفسِه. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists mobility_routine_days_move_order_uidx;`
-- ────────────────────────────────────────────────────────────────────────────

create unique index concurrently if not exists mobility_routine_days_move_order_uidx
  on mobility_routine_days (move_order_id) where move_order_id is not null;
