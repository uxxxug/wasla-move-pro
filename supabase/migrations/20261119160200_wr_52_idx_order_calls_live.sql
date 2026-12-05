-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-52 · مكالمةٌ حيّةٌ واحدةٌ للطلب (رنينٌ أو نشطة) — الحاجزُ الأخيرُ تحتَ قفلِ الطلبِ في
-- `start_order_call`، وفهرسُ قراءةِ الحيّةِ نفسُه. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists order_calls_live_uidx;`
-- ────────────────────────────────────────────────────────────────────────────

create unique index concurrently if not exists order_calls_live_uidx
  on order_calls (order_id) where state in ('ringing', 'active');
