-- A ride's holder names the account its source holds it under and when it
-- left, so the same id from two accounts is two holders and a source that no
-- longer serves a ride is stamped rather than forgotten. The account of an
-- intervals.icu or Garmin holder is the one the library's source of that kind
-- names; a file, the phone and a health store hold a ride under none.
--
-- Every trigger that writes or reads `ride_sources` is dropped before the
-- table is rebuilt and written again after it, so none is left naming a table
-- that is gone. The files and phone sources now connect from the holder a
-- stored ride writes rather than from the shape of its key.

DROP TRIGGER IF EXISTS library_sources_linked_file;
DROP TRIGGER IF EXISTS library_sources_imported_file;
DROP TRIGGER IF EXISTS library_sources_recorded_ride;
DROP TRIGGER IF EXISTS ride_sources_follow_activity_insert;
DROP TRIGGER IF EXISTS ride_sources_follow_activity_link;
DROP TRIGGER IF EXISTS ride_sources_follow_body_insert;
DROP TRIGGER IF EXISTS ride_sources_follow_body_link;

CREATE TABLE ride_sources_by_account (
    activity_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    account_ref TEXT NOT NULL DEFAULT '',
    upstream_ref TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    gone_at INTEGER,
    PRIMARY KEY (kind, account_ref, upstream_ref)
);

INSERT INTO ride_sources_by_account (activity_id, kind, account_ref, upstream_ref, first_seen)
SELECT s.activity_id,
       s.kind,
       CASE WHEN s.kind IN ('intervals', 'garmin')
            THEN COALESCE((SELECT ls.account_ref FROM library_sources ls WHERE ls.kind = s.kind), '')
            ELSE '' END,
       s.upstream_ref,
       s.first_seen
FROM ride_sources s;

DROP TABLE ride_sources;
ALTER TABLE ride_sources_by_account RENAME TO ride_sources;
CREATE INDEX IF NOT EXISTS idx_ride_sources_activity ON ride_sources(activity_id);

-- The intervals.icu link columns stay a cache these follow, under the
-- account the intervals.icu source names.
CREATE TRIGGER IF NOT EXISTS ride_sources_follow_activity_insert
AFTER INSERT ON activities
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
    SELECT NEW.id, 'intervals', acct.ref, NEW.intervals_id, COALESCE(NEW.created_at, 0)
    FROM (SELECT COALESCE((SELECT account_ref FROM library_sources WHERE kind = 'intervals'), '')
                 AS ref) acct
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND account_ref = acct.ref
                        AND upstream_ref = NEW.intervals_id);
END;

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_activity_link
AFTER UPDATE OF intervals_id ON activities
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
    SELECT NEW.id, 'intervals', acct.ref, NEW.intervals_id, COALESCE(NEW.created_at, 0)
    FROM (SELECT COALESCE((SELECT account_ref FROM library_sources WHERE kind = 'intervals'), '')
                 AS ref) acct
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND account_ref = acct.ref
                        AND upstream_ref = NEW.intervals_id);
END;

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_body_insert
AFTER INSERT ON activity_bodies
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
    SELECT NEW.activity_id, 'intervals', acct.ref, NEW.intervals_id, COALESCE(NEW.updated_at, 0)
    FROM (SELECT COALESCE((SELECT account_ref FROM library_sources WHERE kind = 'intervals'), '')
                 AS ref) acct
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND account_ref = acct.ref
                        AND upstream_ref = NEW.intervals_id);
END;

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_body_link
AFTER UPDATE OF intervals_id ON activity_bodies
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
    SELECT NEW.activity_id, 'intervals', acct.ref, NEW.intervals_id, COALESCE(NEW.updated_at, 0)
    FROM (SELECT COALESCE((SELECT account_ref FROM library_sources WHERE kind = 'intervals'), '')
                 AS ref) acct
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND account_ref = acct.ref
                        AND upstream_ref = NEW.intervals_id);
END;

-- A file a stored ride was read from, or linked into a ride the library
-- already held, connects files; a ride the phone recorded connects the phone.
CREATE TRIGGER IF NOT EXISTS library_sources_linked_file
AFTER INSERT ON ride_sources WHEN NEW.kind = 'file'
BEGIN
    INSERT INTO library_sources (kind, enabled, added_at)
    VALUES ('files', 1, CAST(strftime('%s', 'now') AS INTEGER))
    ON CONFLICT(kind) DO UPDATE SET
        enabled = 1, removed_at = NULL, added_at = excluded.added_at
    WHERE NOT enabled;
END;

CREATE TRIGGER IF NOT EXISTS library_sources_phone_ride
AFTER INSERT ON ride_sources WHEN NEW.kind = 'phone'
BEGIN
    INSERT INTO library_sources (kind, enabled, added_at)
    VALUES ('phone', 1, CAST(strftime('%s', 'now') AS INTEGER))
    ON CONFLICT(kind) DO UPDATE SET
        enabled = 1, removed_at = NULL, added_at = excluded.added_at
    WHERE NOT enabled;
END;

-- Each holder beside the source of its kind. `source_kind` is the word
-- `library_sources` uses for the holder's kind. A holder is connected while
-- that source is enabled under the holder's account, or under any account
-- for a holder that names none, and it has not left.
CREATE VIEW IF NOT EXISTS ride_holders AS
SELECT h.activity_id,
       h.kind,
       h.source_kind,
       h.account_ref,
       h.upstream_ref,
       h.first_seen,
       h.gone_at,
       CASE WHEN h.gone_at IS NULL
                 AND ls.enabled
                 AND (h.account_ref = '' OR ls.account_ref = h.account_ref)
            THEN 1 ELSE 0 END AS connected
FROM (SELECT activity_id, kind, account_ref, upstream_ref, first_seen, gone_at,
             CASE kind
                 WHEN 'file' THEN 'files'
                 WHEN 'health-connect' THEN 'health_connect'
                 WHEN 'apple-health' THEN 'apple_health'
                 ELSE kind
             END AS source_kind
      FROM ride_sources) h
LEFT JOIN library_sources ls ON ls.kind = h.source_kind;
