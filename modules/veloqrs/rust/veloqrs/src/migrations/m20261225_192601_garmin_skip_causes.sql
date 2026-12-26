-- Why a Garmin ride was last passed over, and what it was called, so the error
-- list can say the real reason and name the ride. The pass counts stay in the
-- source's checkpoint: a row here with no count, and a count with no row (every
-- one written before this table), both read, the second with its cause unknown.
CREATE TABLE IF NOT EXISTS garmin_skip_causes (
    garmin_id INTEGER PRIMARY KEY,
    -- The token of a job failure reason.
    cause TEXT NOT NULL,
    -- The ride's name on Garmin, empty when the list gave none.
    name TEXT NOT NULL DEFAULT '',
    -- The ride's local start as Garmin listed it, empty when not known.
    started_at TEXT NOT NULL DEFAULT '',
    noted_at INTEGER NOT NULL
);
