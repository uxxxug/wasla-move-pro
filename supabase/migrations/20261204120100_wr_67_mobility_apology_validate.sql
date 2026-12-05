-- migration-phase: expand
-- ============================================================================
-- `WR-67` — توثيقُ قيدِ `notification_outbox_kind_check` بعدَ توسيعِه بـ`mobility_driver_apology`
-- في `20261204120000`. القيدُ مجموعةٌ فائقةٌ للسابق (نمطُ `WR-13`/`WR-42`).
-- ============================================================================

alter table notification_outbox validate constraint notification_outbox_kind_check;
