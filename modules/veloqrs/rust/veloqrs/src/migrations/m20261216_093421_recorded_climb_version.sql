-- The version of the activity its recorded climb was read from, the census's
-- `icu_sync_date` at the time. A replaced file moves that date, which makes the
-- climb owed again. A row with no version is not asked again.
ALTER TABLE recorded_climbs ADD COLUMN settled_version TEXT;
