-- migration-phase: index
-- ============================================================================
-- `WR-48` — قيدُ التفرّدِ: علاقةُ استقطابٍ فعّالةٌ واحدةٌ لكلِّ مسوّقٍ مستقطَبٍ (First-Touch لا يُبدَّل؛ التصحيحُ الإداريُّ يوسِمُ القديمَ ولا يحذفُه).
-- التراجع: drop index concurrently if exists referral_marketer_recruitments_recruit_active;
-- ============================================================================

create unique index concurrently if not exists referral_marketer_recruitments_recruit_active
  on referral_marketer_recruitments (recruit_marketer_id) where (status = 'active');
