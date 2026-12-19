-- A scanned entry keeps what the file said of its ride, so a preview or a
-- result can list rides by date and say how long each one is without reading
-- the file again.
--
-- `start_local` is the ride's wall-clock start in seconds, `elapsed_s` its
-- elapsed time and `distance_m` its length in metres. `rivals` are the held
-- rows a file placed as new could also be, as a comma-separated list of
-- activity ids. Entries written before this migration leave all four empty.

ALTER TABLE import_entries ADD COLUMN start_local INTEGER;
ALTER TABLE import_entries ADD COLUMN elapsed_s INTEGER;
ALTER TABLE import_entries ADD COLUMN distance_m REAL;
ALTER TABLE import_entries ADD COLUMN rivals TEXT;

CREATE INDEX IF NOT EXISTS import_entries_by_start
    ON import_entries (run_id, class, start_utc);
