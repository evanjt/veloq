-- What each import of files did, entry by entry, and every file it has read.
--
-- `import_runs` is one row per import: where it came from, the collection it
-- walks (the digest of an archive's bytes, or of a folder's listing), its
-- state, the entry it goes on from and a count per outcome. It is the
-- checkpoint the two settings rows held before, so a run left running by a
-- kill is read back with everything it had counted.
--
-- `import_entries` is each entry of a run by its number, with the path the
-- collection names it by, its size, the digest of its bytes and what became
-- of it.
--
-- `import_seen` is every file the library has read, keyed by the full SHA-256
-- of its bytes, with the outcome and what the file said about its ride.
--
-- All three belong to this library on this device: a sign-out takes them and
-- a backup never carries them.

CREATE TABLE IF NOT EXISTS import_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    origin TEXT NOT NULL
        CHECK (origin IN ('picker', 'folder', 'opened', 'share', 'link', 'computer')),
    label TEXT,
    folder_id TEXT,
    collection_digest TEXT,
    state TEXT NOT NULL
        CHECK (state IN ('scanning', 'previewed', 'running', 'done', 'stopped', 'failed')),
    halt_reason TEXT,
    total_entries INTEGER,
    next_entry INTEGER NOT NULL DEFAULT 0,
    stored INTEGER NOT NULL DEFAULT 0,
    ambiguous INTEGER NOT NULL DEFAULT 0,
    linked INTEGER NOT NULL DEFAULT 0,
    held INTEGER NOT NULL DEFAULT 0,
    not_activity INTEGER NOT NULL DEFAULT 0,
    unsupported INTEGER NOT NULL DEFAULT 0,
    unreadable INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    scanned_at INTEGER,
    confirmed_at INTEGER,
    ended_at INTEGER
);

CREATE INDEX IF NOT EXISTS import_runs_by_collection
    ON import_runs (collection_digest, id);

CREATE TABLE IF NOT EXISTS import_entries (
    run_id INTEGER NOT NULL REFERENCES import_runs (id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    path TEXT NOT NULL,
    size INTEGER,
    sha256 TEXT,
    outcome TEXT
        CHECK (outcome IN
            ('stored', 'ambiguous', 'linked', 'held', 'not_activity', 'unsupported', 'unreadable')),
    reason TEXT,
    PRIMARY KEY (run_id, idx)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS import_entries_by_outcome
    ON import_entries (run_id, outcome, idx);

CREATE TABLE IF NOT EXISTS import_seen (
    sha256 TEXT PRIMARY KEY,
    outcome TEXT NOT NULL
        CHECK (outcome IN
            ('stored', 'linked', 'not_activity', 'unsupported', 'unreadable', 'ambiguous')),
    activity_id TEXT,
    file_type TEXT,
    start_utc INTEGER,
    start_local INTEGER,
    sport TEXT,
    elapsed_s INTEGER,
    device_serial INTEGER,
    created_unix INTEGER,
    reason TEXT,
    meta_json TEXT,
    run_id INTEGER,
    seen_at INTEGER NOT NULL
) WITHOUT ROWID;

-- A checkpoint the settings rows held becomes a stopped run, so the same
-- collection picked again goes on where it stood.
INSERT INTO import_runs (origin, collection_digest, state, halt_reason, next_entry, started_at)
SELECT 'picker', collection.value, 'stopped', 'interrupted',
       CAST(next.value AS INTEGER), CAST(strftime('%s', 'now') AS INTEGER)
FROM settings AS collection
JOIN settings AS next ON next.key = 'veloq-import-next'
WHERE collection.key = 'veloq-import-collection';

DELETE FROM settings WHERE key IN ('veloq-import-collection', 'veloq-import-next');
