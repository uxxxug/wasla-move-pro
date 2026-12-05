-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-64 (ADR 0326) · التزكياتُ الواردةُ لصاحبِ الملفّ. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists network_endorsements_subject_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists network_endorsements_subject_idx
  on network_endorsements (subject_user_id);
