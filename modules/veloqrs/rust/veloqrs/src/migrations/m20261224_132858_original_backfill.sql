-- What intervals.icu answered when asked for an activity's original file,
-- for an answer that leaves the activity out of the queue for a while.
--
-- `withheld` marks a 403, which waits for a new version or for the athlete's
-- Try again. `attempts` counts the other answers about that one activity, and
-- a file that would not store, so a file that never arrives stops costing a
-- request each pass. `settled_version` is the census version the answer was
-- read at: a census write that moves it drops the row. The table starts empty,
-- so every activity owed before it is still owed.
CREATE TABLE IF NOT EXISTS original_backfill (
    activity_id TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL DEFAULT 0,
    withheld INTEGER NOT NULL DEFAULT 0,
    settled_version TEXT,
    updated_at INTEGER NOT NULL
);
