-- migration-phase: index
-- ============================================================================
-- `WR-48` — زياراتُ روابطِ الاستقطابِ: بحثُ الإسنادِ بهويّةِ تيليجرامَ وعدُّ «فتحوا الرابط» للوحة.
-- التراجع: drop index concurrently if exists referral_visits_marketer_target_idx;
-- ============================================================================

create index concurrently if not exists referral_visits_marketer_target_idx
  on referral_visits (telegram_id, created_at) where (target = 'marketer');
