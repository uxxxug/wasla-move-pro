-- migration-phase: index
-- ────────────────────────────────────────────────────────────────────────────
-- WR-55 · مكالمةٌ حيّةٌ واحدةٌ للعلاقة (رنينٌ أو نشطة) — الحاجزُ الأخيرُ تحتَ قفلِ العلاقةِ في
-- `start_direct_call`. طورُ الفهرسِ بلا معاملةٍ (CAP-007).
-- التراجع: `drop index concurrently if exists direct_calls_live_uidx;`
-- ────────────────────────────────────────────────────────────────────────────

create unique index concurrently if not exists direct_calls_live_uidx
  on direct_calls (thread_id) where state in ('ringing', 'active');
