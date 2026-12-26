-- A watch on the cable is an import origin of its own, and the library keeps
-- what it has read from each watch.
--
-- `import_runs.origin` is a CHECK list, which SQLite cannot widen in place, so
-- the table is rebuilt with `watch` in it, every row and column kept and its
-- id sequence carried. `import_entries` names it in a cascading foreign key:
-- dropping the old table would delete every entry through that key, so the
-- entries are rebuilt beside it, naming the new table, and the old tables go
-- child first.
--
-- `watch_files` is each file the library has read from a watch: the watch's
-- serial, the folder and name the watch lists it under, the size and time the
-- listing gave, the digest of the bytes read, and whether the file was whole
-- with a checksum that did not match, which marks it damaged on the watch. A
-- file a later listing no longer names keeps its row, so a shorter listing
-- changes nothing. It belongs to this library on this device: a sign-out
-- takes it and a backup never carries it.

CREATE TABLE import_runs_rebuilt (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    origin TEXT NOT NULL
        CHECK (origin IN ('picker', 'folder', 'opened', 'share', 'link', 'computer', 'watch')),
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
    ended_at INTEGER,
    path TEXT,
    wellness_days INTEGER NOT NULL DEFAULT 0,
    walk_starts INTEGER NOT NULL DEFAULT 0,
    attempt_entry INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    wellness_found INTEGER NOT NULL DEFAULT 0,
    wellness_unread INTEGER NOT NULL DEFAULT 0,
    copies INTEGER NOT NULL DEFAULT 0
);

INSERT INTO import_runs_rebuilt (
    id, origin, label, folder_id, collection_digest, state, halt_reason, total_entries,
    next_entry, stored, ambiguous, linked, held, not_activity, unsupported, unreadable,
    started_at, scanned_at, confirmed_at, ended_at, path, wellness_days, walk_starts,
    attempt_entry, attempts, wellness_found, wellness_unread, copies
)
SELECT
    id, origin, label, folder_id, collection_digest, state, halt_reason, total_entries,
    next_entry, stored, ambiguous, linked, held, not_activity, unsupported, unreadable,
    started_at, scanned_at, confirmed_at, ended_at, path, wellness_days, walk_starts,
    attempt_entry, attempts, wellness_found, wellness_unread, copies
FROM import_runs;

-- A dropped scan's id is never handed out again.
DELETE FROM sqlite_sequence WHERE name = 'import_runs_rebuilt';
INSERT INTO sqlite_sequence (name, seq)
SELECT 'import_runs_rebuilt', MAX(seq) FROM sqlite_sequence
WHERE name IN ('import_runs', 'import_runs_rebuilt')
HAVING MAX(seq) IS NOT NULL;

CREATE TABLE import_entries_rebuilt (
    run_id INTEGER NOT NULL REFERENCES import_runs_rebuilt (id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    path TEXT NOT NULL,
    size INTEGER,
    sha256 TEXT,
    outcome TEXT
        CHECK (outcome IN
            ('stored', 'ambiguous', 'linked', 'held', 'not_activity', 'unsupported', 'unreadable')),
    reason TEXT,
    class TEXT
        CHECK (class IS NULL OR class IN
            ('new', 'enhances', 'held', 'not_activity', 'unsupported', 'unreadable')),
    activity_id TEXT,
    start_utc INTEGER,
    sport TEXT,
    adds TEXT,
    start_local INTEGER,
    elapsed_s INTEGER,
    distance_m REAL,
    rivals TEXT,
    listed_name TEXT,
    reason_kind TEXT,
    copy_of INTEGER,
    PRIMARY KEY (run_id, idx)
) WITHOUT ROWID;

INSERT INTO import_entries_rebuilt (
    run_id, idx, path, size, sha256, outcome, reason, class, activity_id, start_utc, sport,
    adds, start_local, elapsed_s, distance_m, rivals, listed_name, reason_kind, copy_of
)
SELECT
    run_id, idx, path, size, sha256, outcome, reason, class, activity_id, start_utc, sport,
    adds, start_local, elapsed_s, distance_m, rivals, listed_name, reason_kind, copy_of
FROM import_entries;

DROP TABLE import_entries;
DROP TABLE import_runs;
ALTER TABLE import_runs_rebuilt RENAME TO import_runs;
ALTER TABLE import_entries_rebuilt RENAME TO import_entries;

CREATE INDEX IF NOT EXISTS import_runs_by_collection
    ON import_runs (collection_digest, id);
CREATE INDEX IF NOT EXISTS import_entries_by_outcome
    ON import_entries (run_id, outcome, idx);
CREATE INDEX IF NOT EXISTS import_entries_by_class
    ON import_entries (run_id, class, idx);
CREATE INDEX IF NOT EXISTS import_entries_by_start
    ON import_entries (run_id, class, start_utc);

CREATE TABLE IF NOT EXISTS watch_files (
    device TEXT NOT NULL,
    folder TEXT NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    -- When the watch said the file last changed, in Unix seconds, if it said.
    modified INTEGER,
    sha256 TEXT NOT NULL,
    damaged INTEGER NOT NULL DEFAULT 0 CHECK (damaged IN (0, 1)),
    run_id INTEGER,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (device, folder, name)
) WITHOUT ROWID;
