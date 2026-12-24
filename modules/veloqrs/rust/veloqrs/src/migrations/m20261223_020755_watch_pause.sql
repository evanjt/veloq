-- When the watch's timer paused the live lift, and when the watch last sent an
-- event, so the phone can tell a pause from a finished lift and offer to finish
-- one the watch has gone quiet on. Null on every row from before the columns.
ALTER TABLE strength_watch_link ADD COLUMN paused_at INTEGER;
ALTER TABLE strength_watch_link ADD COLUMN heard_at INTEGER;
