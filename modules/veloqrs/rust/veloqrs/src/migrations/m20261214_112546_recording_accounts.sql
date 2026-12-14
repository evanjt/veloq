-- A recording's athlete_id names the intervals.icu account it queues to, or
-- nothing. A Garmin library and a files library stamped their own names there,
-- which no account answers to, so those rows end with no account and upload by
-- hand.
UPDATE recordings SET athlete_id = NULL
WHERE athlete_id LIKE 'garmin:%'
   OR athlete_id = (SELECT value FROM settings WHERE key = '__library_id');

-- The upload row of such a ride names the same account, so it goes the same way.
UPDATE OR IGNORE ride_uploads SET account_ref = ''
WHERE account_ref LIKE 'garmin:%'
   OR account_ref = (SELECT value FROM settings WHERE key = '__library_id');
