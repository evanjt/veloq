-- The Garmin pull's checkpoints move from settings rows into the Garmin
-- source's own row, as one JSON object in `cursor_json`, so the checkpoint has
-- one owner and goes with the source. A library that holds checkpoints and no
-- Garmin row gets the row, connected, since a pull had run for it.

INSERT OR IGNORE INTO library_sources (kind, scheme, enabled, added_at)
SELECT 'garmin', 'personal_key', 1, CAST(strftime('%s', 'now') AS INTEGER)
WHERE EXISTS (SELECT 1 FROM settings WHERE key IN (
    'veloq-garmin-pull-watermark',
    'veloq-garmin-backfill-cursor',
    'veloq-garmin-backfill-floor',
    'veloq-garmin-backfill-done',
    'veloq-garmin-pulled',
    'veloq-garmin-pull-skipped',
    'veloq-garmin-wellness-cursor',
    'veloq-garmin-wellness-empty-years',
    'veloq-garmin-wellness-done'));

UPDATE library_sources
SET cursor_json = (
    SELECT json_group_object(key, value) FROM settings WHERE key IN (
        'veloq-garmin-pull-watermark',
        'veloq-garmin-backfill-cursor',
        'veloq-garmin-backfill-floor',
        'veloq-garmin-backfill-done',
        'veloq-garmin-pulled',
        'veloq-garmin-pull-skipped',
    'veloq-garmin-wellness-cursor',
    'veloq-garmin-wellness-empty-years',
    'veloq-garmin-wellness-done')
)
WHERE kind = 'garmin'
  AND EXISTS (SELECT 1 FROM settings WHERE key IN (
        'veloq-garmin-pull-watermark',
        'veloq-garmin-backfill-cursor',
        'veloq-garmin-backfill-floor',
        'veloq-garmin-backfill-done',
        'veloq-garmin-pulled',
        'veloq-garmin-pull-skipped',
    'veloq-garmin-wellness-cursor',
    'veloq-garmin-wellness-empty-years',
    'veloq-garmin-wellness-done'));

DELETE FROM settings WHERE key IN (
    'veloq-garmin-pull-watermark',
    'veloq-garmin-backfill-cursor',
    'veloq-garmin-backfill-floor',
    'veloq-garmin-backfill-done',
    'veloq-garmin-pulled',
    'veloq-garmin-pull-skipped',
    'veloq-garmin-wellness-cursor',
    'veloq-garmin-wellness-empty-years',
    'veloq-garmin-wellness-done');
