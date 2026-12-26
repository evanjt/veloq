-- A lift a watch followed waits for the watch's copy through intervals.icu
-- before its own file is sent. `hold_until` is when the wait ends, in epoch
-- milliseconds, and null for an upload that is not held. Rows already stored
-- are not held.
ALTER TABLE ride_uploads ADD COLUMN hold_until INTEGER;
