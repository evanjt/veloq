-- Files kept for a ride beside its original. A second file for a ride replaces
-- the original only when the original holds no message or field the new one
-- lacks; otherwise the file that is set aside is held here, so the athlete's
-- own bytes are never lost to a fuller copy. One row per file, keyed by the
-- digest of its inflated bytes, so the same bytes are never held twice.
CREATE TABLE IF NOT EXISTS ride_original_extras (
    activity_id TEXT NOT NULL,
    sha256 BLOB NOT NULL,
    source TEXT NOT NULL,
    format TEXT NOT NULL,
    raw_len INTEGER NOT NULL,
    body BLOB NOT NULL,
    kept_at INTEGER NOT NULL,
    PRIMARY KEY (activity_id, sha256)
) WITHOUT ROWID;
