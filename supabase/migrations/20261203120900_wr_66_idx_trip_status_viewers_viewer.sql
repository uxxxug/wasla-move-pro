-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-66 (ADR 0328) · ما يشاهدُه العضوُ — النظرةُ والمحوُ. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists trip_status_viewers_viewer_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists trip_status_viewers_viewer_idx
  on trip_status_viewers (viewer_user_id);
