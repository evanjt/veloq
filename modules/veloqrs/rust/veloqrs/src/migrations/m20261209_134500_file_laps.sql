-- Whether a ride's interval body is the imported file's laps.
--
-- The laps follow the series: a ride whose series are the file's keeps the
-- file's laps as its interval body, and a later change on intervals.icu does
-- not delete them or queue the server's, whose indices address other samples.
-- A row is written when the file's laps are stored. Empty, and so false, on
-- every library from before the column.
ALTER TABLE file_track_checks ADD COLUMN laps_from_file INTEGER NOT NULL DEFAULT 0;
