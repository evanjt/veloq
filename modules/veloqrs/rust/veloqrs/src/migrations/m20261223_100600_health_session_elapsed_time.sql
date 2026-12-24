-- A health session with no track and no distance, such as strength or yoga,
-- takes its elapsed time as its moving time, so its hours count in the weekly
-- and period totals and its card shows a duration.
--
-- An earlier migration zeroed the moving time of every health ride with
-- nothing to measure it from, which took these sessions' hours with it. A
-- ride with a track or a distance stays unmeasured: that is what keeps it out
-- of route records, and route records need a distance as well.
CREATE TEMP TABLE untimed AS
SELECT m.activity_id FROM activity_metrics m
WHERE m.moving_time = 0
  AND m.elapsed_time > 0
  AND m.distance = 0
  AND EXISTS (SELECT 1 FROM ride_sources rs
              WHERE rs.activity_id = m.activity_id
                AND rs.kind IN ('health_connect', 'apple_health'))
  AND NOT EXISTS (SELECT 1 FROM ride_parts p
                  WHERE p.activity_id = m.activity_id
                    AND p.part IN ('track', 'server_figures'));

UPDATE activity_metrics SET moving_time = elapsed_time
WHERE activity_id IN (SELECT activity_id FROM untimed);

UPDATE activity_bodies
SET raw = json_set(raw, '$.moving_time', json_extract(raw, '$.elapsed_time')), raw_crc = NULL
WHERE activity_id IN (SELECT activity_id FROM untimed)
  AND json_valid(raw)
  AND json_type(raw, '$.elapsed_time') IN ('integer', 'real');

DROP TABLE untimed;
