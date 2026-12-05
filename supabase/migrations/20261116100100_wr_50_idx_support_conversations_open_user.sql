-- migration-phase: index
-- ============================================================================
-- محادثةُ الدعمِ — محادثةٌ مفتوحةٌ واحدةٌ لكلِّ مستخدمٍ: الثانيةُ ترتطمُ بالقيدِ مهما تزامنَ
-- الفتحُ (والدالّةُ تقفلُ صفَّ المستخدمِ قبلَه). وهو نفسُه فهرسُ «محادثتي المفتوحة».
-- التراجع: drop index concurrently if exists support_conversations_open_user;
-- ============================================================================

create unique index concurrently if not exists support_conversations_open_user
  on support_conversations (user_id)
  where (status = 'open');
