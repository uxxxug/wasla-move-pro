-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ سجلِّ التدقيقِ بالكيانِ — تتبّعُ القراراتِ الإداريّةِ.
-- التراجع: drop index concurrently if exists referral_audit_log_entity_idx;
-- ============================================================================
create index concurrently if not exists referral_audit_log_entity_idx on referral_audit_log (entity, entity_id, created_at desc);
