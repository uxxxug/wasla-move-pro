-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-64 (ADR 0326) · عضويّاتُ الشخصِ ودعواتُه الواردة. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists circle_members_member_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists circle_members_member_idx
  on circle_members (member_user_id, status);
