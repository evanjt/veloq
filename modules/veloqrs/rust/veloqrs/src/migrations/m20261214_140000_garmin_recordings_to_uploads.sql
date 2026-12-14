-- A Garmin original owed to intervals.icu is its ride's `ride_uploads` row,
-- not a recording the phone never made. Each `kind = 'garmin'` recording
-- already has that row, written beside it, so the recording goes and the
-- ride, its body and its kept original stay. A ride owed an upload with no
-- recording is listed from its body and its upload row.

-- A recording whose ride has no row for the target is given one in the
-- state it was queued in, so the delete never drops the only record of an
-- upload that is still owed.
INSERT OR IGNORE INTO ride_uploads (activity_id, target, account_ref, state)
SELECT COALESCE(engine_activity_id, 'local-recording-' || id),
       'intervals',
       COALESCE(athlete_id, ''),
       'pending'
FROM recordings
WHERE kind = 'garmin'
  AND NOT EXISTS (SELECT 1 FROM ride_uploads u
                  WHERE u.activity_id = COALESCE(recordings.engine_activity_id,
                                                 'local-recording-' || recordings.id)
                    AND u.target = 'intervals');

DELETE FROM recordings WHERE kind = 'garmin';
