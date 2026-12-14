-- What the athlete typed for an entry with no file, kept past its upload. The
-- row is keyed by the ride it became, so confirming the upload deletes the
-- recording and leaves what was typed.
CREATE TABLE IF NOT EXISTS manual_entries (
    activity_id TEXT PRIMARY KEY,
    recording_id TEXT,
    sport TEXT NOT NULL,
    name TEXT NOT NULL,
    start_time INTEGER NOT NULL,
    utc_offset_s INTEGER,
    elapsed_s INTEGER NOT NULL,
    moving_s INTEGER,
    distance_m REAL,
    elevation_gain_m REAL,
    avg_heartrate_bpm REAL,
    description TEXT,
    trainer INTEGER NOT NULL DEFAULT 0,
    commute INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_manual_entries_recording ON manual_entries(recording_id);
