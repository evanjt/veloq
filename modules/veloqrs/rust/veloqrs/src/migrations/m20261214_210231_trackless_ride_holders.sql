-- A ride a released build stored without a track has a metrics row or a body
-- and no `activities` row, as an indoor ride or a pool swim does. The holders
-- were first written from `activities` alone, so such a ride was left with no
-- intervals.icu holder, and no queue or census that asks intervals.icu for a
-- ride by its holder named it again.
--
-- Every stored ride keyed by an intervals.icu id and held by no intervals.icu
-- holder gets one, named by its key, under the account the intervals.icu
-- source names. A key the device minted or imported is not an intervals.icu
-- id and is left as it is.

INSERT OR IGNORE INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
SELECT k.id,
       'intervals',
       COALESCE((SELECT ls.account_ref FROM library_sources ls WHERE ls.kind = 'intervals'), ''),
       k.id,
       0
FROM (SELECT activity_id AS id FROM activity_metrics
      UNION SELECT activity_id FROM activity_bodies) k
WHERE k.id GLOB 'i[0-9]*'
  AND NOT EXISTS (SELECT 1 FROM ride_sources s
                  WHERE s.activity_id = k.id AND s.kind = 'intervals');
