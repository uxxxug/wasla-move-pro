-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-73 · فهرسُ محوِ الحسابِ لمرفقاتِ المحادثةِ المباشرة — `claim_direct_chat_media_purge`
-- تقرأُ بالرافع. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists direct_chat_attachments_uploader_idx;`
-- ────────────────────────────────────────────────────────────────────────────

create index concurrently if not exists direct_chat_attachments_uploader_idx
  on direct_chat_attachments (uploader_user_id, created_at);
