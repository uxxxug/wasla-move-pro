-- migration-phase: validate
-- -----------------------------------------------------------------------------
-- الغرض: مصادقةُ قيدِ `core_event_inbox_event_type_check` المُوسَّعِ في
--   `20261214120000_p17_core_identity_linked.sql`، بقفلٍ أخفَّ من قفلِ الإضافةِ.
-- الحالة: منفّذ فعلياً — يُطبَّقُ على قاعدةِ التكاملِ المؤجَّلةِ فقط (ADR-W04).
-- -----------------------------------------------------------------------------
alter table core_event_inbox
  validate constraint core_event_inbox_event_type_check;
