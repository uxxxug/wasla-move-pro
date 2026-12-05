-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-73 · فهرسُ مكنسةِ مرفقاتِ المحادثةِ المباشرة — `claim_direct_chat_media_sweep` تقرأُ
-- بالحالةِ وموعدِ الانتهاء. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists direct_chat_attachments_status_expires_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists direct_chat_attachments_status_expires_idx
  on direct_chat_attachments (status, expires_at);
