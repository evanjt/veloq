-- The sources a library is filled from, one row per kind: intervals.icu, a
-- Garmin key, files the athlete imported, rides recorded on this phone, and
-- later a health platform. A removed source keeps its row, disabled and
-- stamped, so adding it back is the same row and nothing it brought is lost.
-- Credentials stay in the keychain; a row names the scheme and the account
-- and never holds a secret.
--
-- Seeded from what a library already says about its sources: the athlete id
-- names an intervals.icu account, or a Garmin account when a Garmin-only
-- sign-in wrote it; the Garmin connector flag and the pull's checkpoints say
-- a key was connected; and file, Garmin and recorded keys in the activity
-- list say files were imported, Garmin originals stored and rides recorded,
-- and a file source a ride holds says a file was linked into a synced row.
-- The connector flag moves into the Garmin row and leaves the settings.

CREATE TABLE IF NOT EXISTS library_sources (
    kind TEXT PRIMARY KEY NOT NULL,
    scheme TEXT,
    account_ref TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    added_at INTEGER NOT NULL,
    removed_at INTEGER,
    last_success_at INTEGER,
    last_error TEXT,
    cursor_json TEXT
);

INSERT OR IGNORE INTO library_sources (kind, scheme, account_ref, enabled, added_at)
SELECT 'intervals', NULL, trim(value), 1, CAST(strftime('%s', 'now') AS INTEGER)
FROM settings
WHERE key = '__athlete_id'
  AND trim(value) != ''
  AND trim(value) != 'demo'
  AND trim(value) NOT LIKE 'garmin:%';

INSERT OR IGNORE INTO library_sources (kind, scheme, account_ref, enabled, added_at, removed_at)
SELECT
    'garmin',
    'personal_key',
    (SELECT substr(trim(value), 8) FROM settings
     WHERE key = '__athlete_id' AND trim(value) LIKE 'garmin:%'),
    CASE WHEN on_now THEN 1 ELSE 0 END,
    CAST(strftime('%s', 'now') AS INTEGER),
    CASE WHEN on_now THEN NULL ELSE CAST(strftime('%s', 'now') AS INTEGER) END
FROM (
    SELECT
        EXISTS (SELECT 1 FROM settings
                WHERE key = '__garmin_connector_enabled' AND value = 'true')
        OR EXISTS (SELECT 1 FROM settings
                   WHERE key = '__athlete_id' AND trim(value) LIKE 'garmin:_%') AS on_now,
        EXISTS (SELECT 1 FROM settings WHERE key IN (
                    '__garmin_connector_enabled',
                    'veloq-garmin-pull-watermark',
                    'veloq-garmin-backfill-cursor',
                    'veloq-garmin-backfill-floor',
                    'veloq-garmin-backfill-done',
                    'veloq-garmin-pulled',
                    'veloq-garmin-pull-skipped'))
        OR EXISTS (SELECT 1 FROM settings
                   WHERE key = '__athlete_id' AND trim(value) LIKE 'garmin:_%')
        OR EXISTS (SELECT 1 FROM activities WHERE id LIKE 'src-garmin-%') AS seen
)
WHERE seen;

INSERT OR IGNORE INTO library_sources (kind, scheme, account_ref, enabled, added_at)
SELECT 'files', NULL, NULL, 1, CAST(strftime('%s', 'now') AS INTEGER)
WHERE EXISTS (SELECT 1 FROM activities WHERE id LIKE 'src-file-%')
   OR EXISTS (SELECT 1 FROM ride_sources WHERE kind = 'file');

INSERT OR IGNORE INTO library_sources (kind, scheme, account_ref, enabled, added_at)
SELECT 'phone', NULL, NULL, 1, CAST(strftime('%s', 'now') AS INTEGER)
WHERE EXISTS (SELECT 1 FROM activities WHERE id LIKE 'local-%');

DELETE FROM settings WHERE key = '__garmin_connector_enabled';

-- An imported file and a ride recorded here connect their source as they are
-- stored, whatever path stores them, so the list never lags the rows.
CREATE TRIGGER IF NOT EXISTS library_sources_imported_file
AFTER INSERT ON activities WHEN NEW.id LIKE 'src-file-%'
BEGIN
    INSERT INTO library_sources (kind, enabled, added_at)
    VALUES ('files', 1, CAST(strftime('%s', 'now') AS INTEGER))
    ON CONFLICT(kind) DO UPDATE SET
        enabled = 1, removed_at = NULL, added_at = excluded.added_at
    WHERE NOT enabled;
END;

CREATE TRIGGER IF NOT EXISTS library_sources_recorded_ride
AFTER INSERT ON activities WHEN NEW.id LIKE 'local-%'
BEGIN
    INSERT INTO library_sources (kind, enabled, added_at)
    VALUES ('phone', 1, CAST(strftime('%s', 'now') AS INTEGER))
    ON CONFLICT(kind) DO UPDATE SET
        enabled = 1, removed_at = NULL, added_at = excluded.added_at
    WHERE NOT enabled;
END;

-- A file whose ride the library already held is linked into that row and
-- stores none of its own, so the source it adds to the ride connects files.
CREATE TRIGGER IF NOT EXISTS library_sources_linked_file
AFTER INSERT ON ride_sources WHEN NEW.kind = 'file'
BEGIN
    INSERT INTO library_sources (kind, enabled, added_at)
    VALUES ('files', 1, CAST(strftime('%s', 'now') AS INTEGER))
    ON CONFLICT(kind) DO UPDATE SET
        enabled = 1, removed_at = NULL, added_at = excluded.added_at
    WHERE NOT enabled;
END;
