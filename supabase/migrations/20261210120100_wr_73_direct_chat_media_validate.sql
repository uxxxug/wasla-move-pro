-- migration-phase: validate
-- =============================================================================
-- `WR-73` — توثيقُ قيدَي نوعِ الرسالةِ المباشرةِ (بالصورةِ والصوتِ والفيديو) وحمولةِ الوسيطِ
-- بعدَ إضافتِهما `not valid` في `20261210120000_wr_73_direct_chat_media.sql`. كلُّ صفٍّ قائمٍ
-- `text`/`location`/`call` فيمرُّ القيدان، والتحقّقُ يأخذُ `SHARE UPDATE EXCLUSIVE` فلا يمنعُ الكتابة.
-- التراجع: لا شيءَ يُتراجَعُ عنه هنا — القيدُ الموثَّقُ يُحذَفُ مع هجرتِه الأمّ.
-- =============================================================================

alter table direct_messages validate constraint direct_messages_kind_check;
alter table direct_messages validate constraint direct_messages_media_payload_check;
