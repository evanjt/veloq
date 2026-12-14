-- A phone ride is keyed by its recording, as the save writes it. The backfill
-- before this one named it by its engine key, so those rows move to the
-- recording id, and a local ride no recording names gets its key as its id.
UPDATE OR IGNORE ride_sources
SET upstream_ref = (
    SELECT MIN(r.id) FROM recordings r WHERE r.engine_activity_id = ride_sources.activity_id
)
WHERE kind = 'phone'
  AND upstream_ref = activity_id
  AND EXISTS (SELECT 1 FROM recordings r WHERE r.engine_activity_id = ride_sources.activity_id);

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT a.id, 'phone',
       COALESCE((SELECT MIN(r.id) FROM recordings r WHERE r.engine_activity_id = a.id), a.id),
       COALESCE(a.created_at, 0)
FROM activities a
WHERE a.id LIKE 'local-%'
  AND NOT EXISTS (SELECT 1 FROM ride_sources s WHERE s.activity_id = a.id AND s.kind = 'phone');
