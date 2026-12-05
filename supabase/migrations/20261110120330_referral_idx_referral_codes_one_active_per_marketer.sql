-- migration-phase: index
-- ============================================================================
-- منظومةُ الإحالاتِ — فهرسٌ واحدٌ بمعاملةٍ بلا قفلٍ (CAP-007): قيدُ التفرّدِ: رمزٌ فعّالٌ واحدٌ لكلِّ مسوّقٍ.
-- التراجع: drop index concurrently if exists referral_codes_one_active_per_marketer;
-- ============================================================================
create unique index concurrently if not exists referral_codes_one_active_per_marketer
  on referral_codes (marketer_id) where (status = 'active');
