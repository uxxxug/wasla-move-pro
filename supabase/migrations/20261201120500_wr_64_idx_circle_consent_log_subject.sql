-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-64 (ADR 0326) · تجهيلُ المحوِ يبحثُ بـ`subject_user_id`. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists circle_consent_log_subject_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists circle_consent_log_subject_idx
  on circle_consent_log (subject_user_id);
