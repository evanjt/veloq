-- The week plan line a live strength session was started from. The finish
-- joins the activity it writes to that line, so the join survives a relaunch
-- mid-session. Null on every session from before the column, and on one that
-- was not started from a line.
ALTER TABLE strength_sessions ADD COLUMN line_id TEXT;
