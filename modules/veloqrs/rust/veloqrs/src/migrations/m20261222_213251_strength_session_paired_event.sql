-- The planned workout a live strength session was started from. The finish
-- copies it into the recording it writes, so the recording is paired to the
-- event as a ride recorded from a planned workout is. Null on every session
-- from before the column, and on one that was started blank.
ALTER TABLE strength_sessions ADD COLUMN paired_event_id INTEGER;
