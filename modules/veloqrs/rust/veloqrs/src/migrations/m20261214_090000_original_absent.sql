-- The activities intervals.icu was asked for an original file and holds none
-- for (a manual entry, or a file the server will not serve). One row per
-- activity key, so the fetch does not ask again.
CREATE TABLE IF NOT EXISTS original_absent (
    activity_id TEXT PRIMARY KEY,
    checked_at INTEGER NOT NULL
);
