-- Set once the athlete corrects the sets of a finished lift, on the phone or
-- from the watch, so a watch's file that arrives later never fills over a
-- correction. A lift from before the column was never marked.
ALTER TABLE strength_sessions ADD COLUMN sets_corrected INTEGER NOT NULL DEFAULT 0;
