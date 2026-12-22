-- The climb of a ride read from a GPX or TCX file or a health session is
-- counted by the engine's gain rule over its altitudes.
--
-- Builds before this one stored the sum of every positive step between
-- consecutive altitudes, which counts each wobble of a noisy altitude as
-- climb. The track and series read from the ride's kept original are owed
-- again, so the pass that re-derives parts from what the phone keeps decodes
-- the original and writes the climb into the body. A body intervals.icu served
-- carries its own climb and is left.
UPDATE ride_parts SET derivation = 0, looked = 0
WHERE part IN ('track', 'series')
  AND EXISTS (SELECT 1 FROM ride_originals o
              WHERE o.activity_id = ride_parts.activity_id
                AND o.format IN ('gpx', 'tcx', 'health')
                AND o.source = ride_parts.origin)
  AND NOT EXISTS (SELECT 1 FROM ride_parts s
                  WHERE s.activity_id = ride_parts.activity_id
                    AND s.part = 'server_figures');
