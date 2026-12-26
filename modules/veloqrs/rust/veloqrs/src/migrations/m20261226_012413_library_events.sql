-- What happened to the library itself, which no other store keeps: an upgrade
-- from one schema to another, a restore of a backup, and a clear of what the
-- engine derives. The full log reads it beside the runs and the ledgers.
--
-- `at_ms` is when it happened, in epoch milliseconds. `kind` is upgrade,
-- restore or clear. `from_version` and `to_version` are the schema versions of
-- an upgrade, null on any other row. `details` holds what the event counted,
-- as JSON. A sign-out empties the table, and a wipe writes no row.
--
-- The table starts empty: nothing from before it is written back.
CREATE TABLE library_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at_ms INTEGER NOT NULL,
    kind TEXT NOT NULL,
    from_version INTEGER,
    to_version INTEGER,
    details TEXT
);

CREATE INDEX idx_library_events_at ON library_events (at_ms);
