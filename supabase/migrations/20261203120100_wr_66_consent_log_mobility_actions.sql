-- migration-phase: contract
-- ============================================================================
-- الغرض: WR-66 (ADR 0328) — توسيعُ أفعالِ `circle_consent_log` بمنحِ مشاهدةِ حالةِ الرحلةِ
--   وسحبِه (`mobility.viewer_grant` و`mobility.viewer_revoke`): موافقةُ المالكِ على أن يرى عضوٌ
--   من دائرتِه حالةَ الرحلةِ في نافذتِها تُسجَّلُ في السجلِّ الإلحاقيِّ نفسِه لا في سجلٍّ موازٍ.
-- الحالة: منفَّذ فعلياً — 2026-12-01.
-- ينتمي إلى: supabase/migrations
--
-- ## الطور
--   إسقاطُ القيدِ وإعادتُه بالاسمِ نفسِه ومجموعةٍ فائقةٍ في معاملةٍ واحدةٍ يملكُها المُطبِّق (نمطُ
--   `20261012160000` لقيدِ `notification_outbox_kind_check`). `not valid` فلا مسحَ تحتَ قفلٍ
--   حاجز، والمصادقةُ في `20261203120200`. والمجموعةُ الجديدةُ تحوي القديمةَ كلَّها فكلُّ صفٍّ قائمٍ يمرّ.
--
-- ## التراجع
--   إعادةُ القيدِ بالقائمةِ السابقةِ بعدَ حذفِ صفوفِ الفعلينِ الجديدين — والسجلُّ إلحاقيٌّ فلا يُحذَفُ
--   منه شيءٌ في الإنتاج؛ فالعودةُ بالشيفرةِ وحدَها (`code-only`): الإصدارُ السابقُ لا يكتبُ الفعلينِ
--   ولا يقرؤهما، والقيدُ الأوسعُ لا يكسرُه.
-- ============================================================================

alter table circle_consent_log drop constraint if exists circle_consent_log_action_check;
alter table circle_consent_log add constraint circle_consent_log_action_check
  check (action in (
    'circle.create', 'circle.delete', 'circle.invite', 'circle.invite_accept',
    'circle.invite_decline', 'circle.leave', 'circle.member_remove', 'circle.notification_policy',
    'relationship.saved', 'relationship.restricted', 'relationship.blocked', 'relationship.cleared',
    'endorsement.give', 'endorsement.revoke', 'endorsement.display', 'endorsement.hide',
    'mobility.viewer_grant', 'mobility.viewer_revoke'
  )) not valid;
