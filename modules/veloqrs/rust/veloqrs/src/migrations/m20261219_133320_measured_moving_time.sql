-- The moving time of a ride read from a GPX or TCX file or a health session,
-- which record no timer, is measured from its samples.
--
-- Builds before this one gave such a ride its elapsed time as its moving time.
-- The track and series read from its kept original are owed again, so the pass
-- that re-derives parts from what the phone keeps decodes the original and
-- measures the moving time into the body. A body intervals.icu served carries
-- its own moving time and is left.
UPDATE ride_parts SET derivation = 0, looked = 0
WHERE part IN ('track', 'series')
  AND EXISTS (SELECT 1 FROM ride_originals o
              WHERE o.activity_id = ride_parts.activity_id
                AND o.format IN ('gpx', 'tcx', 'health')
                AND o.source = ride_parts.origin)
  AND NOT EXISTS (SELECT 1 FROM ride_parts s
                  WHERE s.activity_id = ride_parts.activity_id
                    AND s.part = 'server_figures');

-- A ride with nothing to measure from has no moving time: a health session
-- that kept no original, or a ride whose original gave no track and no series.
-- Its metrics row reads 0, which leaves it out of the route records, and its
-- body loses the elapsed time it carried as moving time and the average speed
-- over it. A rewritten body loses its check, which the next fill gives it
-- again.
CREATE TEMP TABLE unmeasured AS
SELECT b.activity_id FROM activity_bodies b
WHERE json_valid(b.raw)
  AND (json_type(b.raw, '$.moving_time') IS NOT NULL
       OR json_type(b.raw, '$.average_speed') IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM ride_parts s
                  WHERE s.activity_id = b.activity_id AND s.part = 'server_figures')
  AND (
    (EXISTS (SELECT 1 FROM ride_originals o
             WHERE o.activity_id = b.activity_id AND o.format IN ('gpx', 'tcx', 'health'))
     AND NOT EXISTS (SELECT 1 FROM ride_parts p
                     WHERE p.activity_id = b.activity_id AND p.part IN ('track', 'series')))
    OR
    (EXISTS (SELECT 1 FROM ride_sources rs
             WHERE rs.activity_id = b.activity_id
               AND rs.kind IN ('health_connect', 'apple_health'))
     AND NOT EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = b.activity_id))
  );

UPDATE activity_metrics SET moving_time = 0
WHERE activity_id IN (SELECT activity_id FROM unmeasured);

UPDATE activity_bodies
SET raw = json_remove(raw, '$.moving_time', '$.average_speed'), raw_crc = NULL
WHERE activity_id IN (SELECT activity_id FROM unmeasured);

DROP TABLE unmeasured;
