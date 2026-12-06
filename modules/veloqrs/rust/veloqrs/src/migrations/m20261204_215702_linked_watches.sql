-- The watches that have read the library, one row per platform. A watch is
-- paired by its platform and presents no certificate, so it has no row in
-- `linked_devices`, which is keyed by a pinned fingerprint and is what admits
-- a peer. This table admits nothing: it records that a watch said hello, so
-- Settings can list it beside the linked browsers.
--
-- `platform` is `ios` or `android`. Empty on every library from before the
-- table.
CREATE TABLE linked_watches (
    platform TEXT PRIMARY KEY CHECK (platform IN ('ios', 'android')),
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
);
