-- migration-phase: index
-- الغرض: WR-84 — مطابقةُ ويبهوكِ الاستردادِ بمرجعِ دفعةِ المزوّد (`find_provider_refunds_by_transaction`).
-- الحالة: منفَّذ فعلياً — 2026-12-11. التراجع: drop index concurrently if exists provider_refunds_transaction_idx;
create index concurrently if not exists provider_refunds_transaction_idx
  on provider_refunds (provider, provider_transaction_id);
