-- The stored parts of a ride that failed their check and are owed a repair.
--
-- A reader that meets a track or a series that does not decode notes the ride
-- and the part here, once, and the repair pass works the rows: from the kept
-- original, else from the source by letting the row go so the download is
-- owed again. `part` is `track`, or `series:` and the series kind. A row with
-- `lost_at` set had nothing left to restore it from: the pass does not try it
-- again, and the ride's screen reads it to say the part could not be read.
-- Empty on every library from before the table.
CREATE TABLE IF NOT EXISTS stored_part_repairs (
    activity_id TEXT NOT NULL,
    part TEXT NOT NULL,
    noted_at INTEGER NOT NULL,
    lost_at INTEGER,
    PRIMARY KEY (activity_id, part)
);
