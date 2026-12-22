-- The moving time of a ride read from a GPX or TCX file or a health session
-- is measured at its sport family's stop speed, over the spans between
-- distance readings.
--
-- Builds before this one measured every sport at one floor of 1 m/s and only
-- over adjacent samples, so a slow hike or swim kept little of its time and a
-- session with a distance reading every few seconds kept none. The track and
-- series read from the ride's kept original are owed again, so the pass that
-- re-derives parts from what the phone keeps decodes the original and writes
-- the moving time and average speed into the body. A body intervals.icu
-- served carries its own and is left.
UPDATE ride_parts SET derivation = 0, looked = 0
WHERE part IN ('track', 'series')
  AND EXISTS (SELECT 1 FROM ride_originals o
              WHERE o.activity_id = ride_parts.activity_id
                AND o.format IN ('gpx', 'tcx', 'health')
                AND o.source = ride_parts.origin)
  AND NOT EXISTS (SELECT 1 FROM ride_parts s
                  WHERE s.activity_id = ride_parts.activity_id
                    AND s.part = 'server_figures');
