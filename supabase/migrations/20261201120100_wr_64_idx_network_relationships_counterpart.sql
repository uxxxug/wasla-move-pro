-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-64 (ADR 0326) · حظرُ الطرفِ الآخرِ وتقييدُه يُقرآنِ بـ`counterpart_user_id`. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists network_relationships_counterpart_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists network_relationships_counterpart_idx
  on network_relationships (counterpart_user_id, state);
