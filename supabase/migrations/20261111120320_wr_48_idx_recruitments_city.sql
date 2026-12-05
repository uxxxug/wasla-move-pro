-- migration-phase: index
-- ============================================================================
-- `WR-48` — قراءةُ لوحةِ الإدارةِ لكلِّ مدينةٍ بالتاريخ.
-- التراجع: drop index concurrently if exists referral_marketer_recruitments_city_idx;
-- ============================================================================

create index concurrently if not exists referral_marketer_recruitments_city_idx
  on referral_marketer_recruitments (city_id, attributed_at desc);
