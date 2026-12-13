-- migration-phase: validate
-- =============================================================================
-- WR-89: مصادقةُ المفتاحَين الأجنبيَّين المُضافَين `not valid` في 20261215140000
-- (`bookings_offering_fk` و`bookings_rebooked_from_fk`) بقفلِ `share update exclusive`
-- لا يحجبُ الكتابة. تفشلُ إن وُجدَ صفٌّ يشيرُ إلى عرضٍ أو حجزٍ غيرِ موجود.
-- =============================================================================

alter table public.bookings validate constraint bookings_offering_fk;
alter table public.bookings validate constraint bookings_rebooked_from_fk;
