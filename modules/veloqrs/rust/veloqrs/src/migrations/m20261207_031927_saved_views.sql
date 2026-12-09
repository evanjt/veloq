-- Pages the athlete named and kept.
--
-- A view is a name and the address of a page, which the engine stores as text
-- and never reads into. The athlete made them and no sync refills them, so the
-- table is a record and travels with a backup. `position` is the order the
-- athlete arranged them in.

CREATE TABLE IF NOT EXISTS saved_views (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
);
