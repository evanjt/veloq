-- The count of corrections to a lift's sets that the intervals.icu copy Garmin
-- supplied does not hold yet. It is sent only on the athlete's tap, so it stays
-- until a file carrying the sets lands. Zero when nothing is owed.
ALTER TABLE lift_pairs ADD COLUMN garmin_owed INTEGER NOT NULL DEFAULT 0;
