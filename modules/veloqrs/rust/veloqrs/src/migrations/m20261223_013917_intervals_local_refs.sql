-- An intervals.icu holder whose id is a key this library minted is false. A
-- Garmin original that absorbed a phone recording or an imported file took
-- that row's key as the id intervals.icu holds the ride by, and dropped the
-- real one. intervals.icu never gives such an id, so the holder is dropped, and
-- the next page that lists the ride links it again by its Garmin id or by its
-- start and sport.

DELETE FROM ride_sources
WHERE kind = 'intervals'
  AND (upstream_ref LIKE 'local-%' OR upstream_ref LIKE 'src-%');
