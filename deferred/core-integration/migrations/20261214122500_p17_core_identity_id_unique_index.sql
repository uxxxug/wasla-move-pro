-- migration-phase: index
-- -----------------------------------------------------------------------------
-- الغرض: هويّةُ CORE الواحدةُ لا تُربَطُ بمستخدمَينِ عندَ MOVE (لا دمجَ صامتاً، B-2):
--   `apply_core_identity_linked` تفحصُ ذلكَ تحتَ قفلٍ، وهذا الفهرسُ يجعلُه قيداً
--   لا عادةً.
-- لماذا ملفٌّ وحدَه: `create index concurrently` لا تُقبَلُ داخلَ معاملةٍ، فيُرسَلُ
--   ملفُّ طورِ `index` عبارةً واحدةً بلا معاملةٍ — فلا تُجمَعُ مع غيرِها (CAP-007).
-- الحالة: منفّذ فعلياً — يُطبَّقُ على قاعدةِ التكاملِ المؤجَّلةِ فقط (ADR-W04).
-- -----------------------------------------------------------------------------
create unique index concurrently if not exists wasla_identities_core_identity_id_key
  on wasla_identities (core_identity_id) where core_identity_id is not null;
