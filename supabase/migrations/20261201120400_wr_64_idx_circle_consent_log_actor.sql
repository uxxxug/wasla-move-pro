-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-64 (ADR 0326) · حصّةُ الدعواتِ اليوميّة (20) تُعَدُّ بـ`actor_user_id, action, created_at`. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists circle_consent_log_actor_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists circle_consent_log_actor_idx
  on circle_consent_log (actor_user_id, action, created_at);
