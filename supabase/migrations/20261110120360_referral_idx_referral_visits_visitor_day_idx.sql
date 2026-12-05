-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): فهرسُ بصمةِ
-- الزائرِ بالوقتِ — تمييزُ الزياراتِ الفريدةِ (date(created_at) ليست IMMUTABLE
-- فالفهرسُ على العمودينِ الخامينِ والعدُّ الفريدُ باليومِ يحسبُه الاستعلامُ).
-- التراجع: drop index concurrently if exists referral_visits_visitor_day_idx;
-- ============================================================================

create index concurrently if not exists referral_visits_visitor_day_idx
  on referral_visits (visitor_hash, created_at);
