-- The launch's athlete stamp is retired: an account belongs to its source row,
-- and demo fixtures carry a marker of their own.
--
-- An intervals.icu account the stamp names moves to the intervals.icu row when
-- that row names none. With no row at all it is written to a removed one, so
-- the account is kept and nothing is connected by an upgrade. A Garmin stamp
-- fills a Garmin row that names no account. A demo stamp becomes the demo
-- marker. Then the stamp is deleted.

UPDATE library_sources
SET account_ref = (SELECT trim(value) FROM settings WHERE key = '__athlete_id')
WHERE kind = 'intervals'
  AND trim(coalesce(account_ref, '')) = ''
  AND EXISTS (
      SELECT 1 FROM settings
      WHERE key = '__athlete_id'
        AND trim(value) != ''
        AND trim(value) != 'demo'
        AND trim(value) NOT LIKE 'garmin:%');

INSERT OR IGNORE INTO library_sources (kind, scheme, account_ref, enabled, added_at, removed_at)
SELECT
    'intervals',
    NULL,
    trim(value),
    0,
    CAST(strftime('%s', 'now') AS INTEGER),
    CAST(strftime('%s', 'now') AS INTEGER)
FROM settings
WHERE key = '__athlete_id'
  AND trim(value) != ''
  AND trim(value) != 'demo'
  AND trim(value) NOT LIKE 'garmin:%';

UPDATE library_sources
SET account_ref = (SELECT substr(trim(value), 8) FROM settings WHERE key = '__athlete_id')
WHERE kind = 'garmin'
  AND trim(coalesce(account_ref, '')) = ''
  AND EXISTS (
      SELECT 1 FROM settings
      WHERE key = '__athlete_id' AND trim(value) LIKE 'garmin:_%');

INSERT OR REPLACE INTO settings (key, value)
SELECT '__demo_library', '1'
FROM settings
WHERE key = '__athlete_id' AND trim(value) = 'demo';

DELETE FROM settings WHERE key = '__athlete_id';
