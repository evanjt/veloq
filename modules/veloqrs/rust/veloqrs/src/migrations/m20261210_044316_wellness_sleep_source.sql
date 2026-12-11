-- Whether a wellness day's sleep total was written by a health platform:
-- 'platform' for one, NULL for one intervals.icu or a Garmin key served. A
-- platform total is replaced by the platform's corrected one, and any other
-- total is never replaced by it.
--
-- A day from before the column that holds sleep and nothing intervals.icu
-- or Garmin serves (no load, score or vitals mark) was written by a
-- platform alone, and reads as one.
ALTER TABLE wellness ADD COLUMN sleep_source TEXT;
UPDATE wellness SET sleep_source = 'platform'
 WHERE sleep_secs IS NOT NULL
   AND ctl IS NULL AND atl IS NULL AND sleep_score IS NULL
   AND vitals_source IS NULL;
