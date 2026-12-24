-- The activities a library rebuild lost that no source sends again: read from
-- a file, recorded on this phone or read from a health store, with nothing left
-- of them. One row each, under the rebuild that lost it, naming the day, the
-- sport and where it came from so the athlete knows which to bring back. The
-- rows go with their rebuild past the last five.
CREATE TABLE IF NOT EXISTS library_rebuild_losses (
    rebuild_id INTEGER NOT NULL,
    activity_key TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    start_local INTEGER,
    sport TEXT,
    PRIMARY KEY (rebuild_id, activity_key)
);
