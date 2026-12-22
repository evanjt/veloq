-- What a computer that is no longer linked had changed, kept for the athlete
-- to read.
--
-- Removing a link, by the phone, by the computer itself or by lapsing, copies
-- the link's name and its write log here in the same step that deletes the
-- link, so the history outlives it. A row goes after 90 days, or when the
-- athlete clears the list. Empty on every library from before the table.
CREATE TABLE removed_links (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    linked_at INTEGER NOT NULL,
    removed_at INTEGER NOT NULL,
    removed_by TEXT NOT NULL
);

CREATE TABLE removed_link_writes (
    id INTEGER PRIMARY KEY,
    removed_id INTEGER NOT NULL REFERENCES removed_links(id) ON DELETE CASCADE,
    method TEXT NOT NULL,
    target_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    at INTEGER NOT NULL
);

CREATE INDEX idx_removed_link_writes_removed ON removed_link_writes(removed_id, id);

-- Whether a write is one the trim keeps for 90 days, up to its own cap:
-- a delete, an import or an export of the library.
ALTER TABLE remote_writes ADD COLUMN kept INTEGER NOT NULL DEFAULT 0;
