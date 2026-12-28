-- The device copy becomes a destination the athlete chooses. Earlier builds
-- wrote it on Android for everyone unless stopped. A library that picked a
-- folder, or whose device copy ever took a copy, chose it and keeps it.
INSERT OR REPLACE INTO settings (key, value)
SELECT '__backup_folder_on', '1'
WHERE COALESCE((SELECT value FROM settings WHERE key = '__backup_folder_off'), '') <> '1'
  AND (
    EXISTS (SELECT 1 FROM settings WHERE key = '__backup_folder' AND value <> '')
    OR EXISTS (
      SELECT 1 FROM settings
      WHERE key = '__last_backup_by_destination'
        AND json_valid(value)
        AND json_type(value, '$.folder') IS NOT NULL
    )
  );

-- A device copy nobody chose owes nothing and has no failure to report.
UPDATE settings
SET value = json_remove(value, '$.folder', '$."folder:objects"')
WHERE key = '__last_backup_failure'
  AND json_valid(value)
  AND json_type(value) = 'object'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '__backup_folder_on');

UPDATE settings
SET value = (
  SELECT json_group_array(owed.value) FROM json_each(settings.value) AS owed
  WHERE owed.value <> 'folder'
)
WHERE key IN ('__backup_owed_carriers', '__backup_owed_asked')
  AND json_valid(value)
  AND json_type(value) = 'array'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '__backup_folder_on');

-- With no destination chosen and none that ever took a copy, the phone's own
-- failure came from runs nobody asked for.
UPDATE settings
SET value = json_remove(value, '$.device')
WHERE key = '__last_backup_failure'
  AND json_valid(value)
  AND json_type(value) = 'object'
  AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '__backup_folder_on')
  AND NOT EXISTS (
    SELECT 1 FROM settings
    WHERE key = '__last_backup_by_destination'
      AND json_valid(value)
      AND json_type(value) = 'object'
      AND value <> '{}'
  )
  AND NOT EXISTS (
    SELECT 1 FROM settings
    WHERE key = '__backup_owed_carriers'
      AND json_valid(value)
      AND json_array_length(value) > 0
  );

-- Absent now reads as off, so the stop mark has nothing left to say.
DELETE FROM settings WHERE key = '__backup_folder_off';
