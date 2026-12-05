-- migration-phase: index
-- ============================================================================
-- محادثةُ الدعمِ — آخرُ رسائلِ المحادثةِ ومُشارِكوها يُقرَآنِ بمعرّفِها مرتّبةً بالزمن.
-- التراجع: drop index concurrently if exists support_conversation_messages_conv;
-- ============================================================================

create index concurrently if not exists support_conversation_messages_conv
  on support_conversation_messages (conversation_id, created_at);
