-- What a source answered for a wellness day, kept whole beside the figures
-- read out of it. A Garmin day holds each of Garmin's answers that carried
-- the day (its daily summary, HRV, sleep, weight and VO2max entries) as one
-- JSON object keyed by the answer, so what no column reads yet (stress, Body
-- Battery, respiration, pulse-ox, the HRV baseline and status) is on the
-- phone. A source that answers nothing beyond its figures leaves it NULL.
ALTER TABLE wellness_upstream ADD COLUMN raw TEXT;

-- The Garmin days stored before this hold no answer, so Garmin's wellness
-- history is walked once more from the trailing week back, each day stored
-- again with what Garmin answered. The rides' checkpoints stay.
UPDATE library_sources
   SET cursor_json = json_remove(
           cursor_json,
           '$."veloq-garmin-wellness-cursor"',
           '$."veloq-garmin-wellness-empty-years"',
           '$."veloq-garmin-wellness-done"'
       )
 WHERE kind = 'garmin' AND cursor_json IS NOT NULL;
