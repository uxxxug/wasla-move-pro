-- migration-phase: validate
-- `WR-44`: تثبيتُ قيدَي `20261109040000` بعدَ أن صارا يحكمانِ كلَّ إدخالٍ جديدٍ.
alter table destination_landmarks validate constraint destination_landmarks_kind_check;
alter table destination_landmarks validate constraint destination_landmarks_alt_names_check;
