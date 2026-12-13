-- migration-phase: validate
-- =============================================================================
-- WR-90 الشريحة الثانية: مصادقةُ قيدَي 20261215130100 بقفلِ `share update exclusive`
-- لا يحجبُ الكتابة. تفشلُ إن وُجدَ صفٌّ مخالف، فلا يُعلَنُ القيدُ صحيحًا وهو ليس كذلك.
-- =============================================================================

alter table public.bookings validate constraint bookings_status_valid;
alter table public.bookings validate constraint bookings_completed_at_coherent;
