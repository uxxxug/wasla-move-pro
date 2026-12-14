-- migration-phase: index
-- WR-97: فهرسُ الكانس — الطلباتُ المعلَّقةُ مرتّبةً بمهلتِها.
create index concurrently if not exists bookings_requested_hold_idx
  on bookings (hold_expires_at, id) where status = 'requested';
