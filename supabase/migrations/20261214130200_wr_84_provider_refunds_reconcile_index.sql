-- migration-phase: index
-- الغرض: WR-84 — فهرسُ مراجعةِ المحاولاتِ المفتوحة (`list_open_provider_refunds`) ومطابقةِ
--   الويبهوكِ بمرجعِ دفعةِ المزوّد (`find_provider_refunds_by_transaction`).
-- الحالة: منفَّذ فعلياً — 2026-12-11. التراجع: drop index concurrently if exists provider_refunds_open_city_idx;
create index concurrently if not exists provider_refunds_open_city_idx
  on provider_refunds (city_id, updated_at)
  where status in ('requested', 'pending');
