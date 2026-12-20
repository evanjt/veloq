-- Each climb row names the climbing read its sport counts in and whether its
-- track's elevation is one a read trusts, and each window's shown rows of one
-- family are kept in the order a best is read: fastest first, the lowest
-- activity id first on a tie.
--
-- The Best Efforts judgement and the climb card read the best per family,
-- window and period. Without the order each read took every climb row of the
-- library, so storing one activity cost steps for every row the library held.
--
-- `family` is the base sport of the read whose family holds the activity's
-- sport, set by the writer of the rows, which every change of sport calls.
-- `shown` is 1 while the track's elevation came from the device, 2, or was
-- recorded on the phone, 3. The writer sets it from the track, and the
-- triggers below follow every change of the track's source, since a source
-- is recorded without the rows being measured again.
--
-- The rows stored before this version carry neither, so they are cleared and
-- the backfill measures each activity again. No point, time or section moves
-- here.

ALTER TABLE activity_climb_bests ADD COLUMN family TEXT;
ALTER TABLE activity_climb_bests ADD COLUMN shown INTEGER NOT NULL DEFAULT 0;

DELETE FROM activity_climb_bests;

CREATE INDEX IF NOT EXISTS idx_activity_climb_bests_family_window_vam
    ON activity_climb_bests (family, window_s, vam DESC, activity_id)
    WHERE shown = 1;

CREATE TRIGGER IF NOT EXISTS climb_bests_shown_track_ai AFTER INSERT ON gps_tracks
BEGIN
    UPDATE activity_climb_bests SET shown = NEW.elevation_source IN (2, 3)
    WHERE activity_id = NEW.activity_id AND shown IS NOT (NEW.elevation_source IN (2, 3));
END;

CREATE TRIGGER IF NOT EXISTS climb_bests_shown_track_au AFTER UPDATE OF elevation_source ON gps_tracks
BEGIN
    UPDATE activity_climb_bests SET shown = NEW.elevation_source IN (2, 3)
    WHERE activity_id = NEW.activity_id AND shown IS NOT (NEW.elevation_source IN (2, 3));
END;
