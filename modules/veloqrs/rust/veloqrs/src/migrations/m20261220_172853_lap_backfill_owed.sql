-- The activities whose laps the backfill owes a look.
--
-- The backfill fills a lap's time from the ride's time stream, its heart rate
-- and power from the ride's series, and any of the three a retention prune
-- kept. A lap it read and could not fill keeps its NULL until one of those
-- inputs arrives, and a lap with no strap keeps a NULL heart rate for good, so
-- a pass that chose its laps by their columns read every lap of the library
-- each time. A pass reads only the activities marked here and clears their
-- marks, and triggers mark an activity again whenever one of its laps is
-- written or reset, or one of the inputs arrives.
--
-- An activity marked with nothing to fill is read once and cleared. The
-- triggers are made on every open, beside the ranking's, because a rebuild of
-- a table drops the triggers on it.

CREATE TABLE IF NOT EXISTS lap_backfill_owed (
    activity_id TEXT PRIMARY KEY
) WITHOUT ROWID;

INSERT OR IGNORE INTO lap_backfill_owed (activity_id)
SELECT DISTINCT activity_id FROM section_activities
WHERE end_index > start_index
  AND (lap_time IS NULL OR avg_hr IS NULL OR avg_power IS NULL);
