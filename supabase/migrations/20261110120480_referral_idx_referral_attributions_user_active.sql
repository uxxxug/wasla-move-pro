-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): قيدُ التفرّدِ —
-- إسنادٌ فعّالٌ واحدٌ لكلِّ مستخدمٍ؛ الإسنادُ المُصحَّحُ (reassigned) يبقى سجلّاً
-- تاريخيّاً مقروءاً بلا أن يمنعَ إسناداً فعّالاً جديداً بعدَ تصحيحِ الإدارةِ.
-- التراجع: drop index concurrently if exists referral_attributions_user_active;
-- ============================================================================

create unique index concurrently if not exists referral_attributions_user_active
  on referral_attributions (user_id) where (status = 'active');
