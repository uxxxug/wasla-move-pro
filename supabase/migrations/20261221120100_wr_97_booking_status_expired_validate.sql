-- migration-phase: validate
-- =============================================================================
-- WR-97: مصادقةُ قيدِ 20261221120000 بقفلِ `share update exclusive` لا يحجبُ الكتابة.
-- =============================================================================

alter table public.bookings validate constraint bookings_status_valid;
