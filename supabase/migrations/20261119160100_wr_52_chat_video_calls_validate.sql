-- migration-phase: validate
-- =============================================================================
-- `WR-52` — توثيقُ القيودِ الموسَّعةِ في `20261119160000_wr_52_chat_video_calls.sql` (نوعا
-- `video`/`call`، ومرفقُ الفيديو بحدِّه ومدّتِه). توسيعٌ لا تضييق: كلُّ صفٍّ قائمٍ يمرُّ، والتحقّقُ
-- يأخذُ `SHARE UPDATE EXCLUSIVE` فلا يمنعُ الكتابة.
-- التراجع: لا شيءَ يُتراجَعُ عنه هنا — القيدُ الموثَّقُ يُحذَفُ مع هجرتِه الأمّ.
-- =============================================================================

alter table order_messages validate constraint order_messages_kind_check;
alter table order_messages validate constraint order_messages_media_payload_check;
alter table order_chat_attachments validate constraint order_chat_attachments_kind_check;
alter table order_chat_attachments validate constraint order_chat_attachments_mime_check;
alter table order_chat_attachments validate constraint order_chat_attachments_size_check;
alter table order_chat_attachments validate constraint order_chat_attachments_video_duration_check;
