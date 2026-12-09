-- Every upstream a ride is known by: the id intervals.icu or Garmin gave it, the
-- digest of a file it was read from, or the phone that recorded it. A ride keeps
-- one row per source, so a Garmin ride linked into an imported file's row is
-- still known as held, and a file linked into a synced row is not read again.
CREATE TABLE IF NOT EXISTS ride_sources (
    activity_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    upstream_ref TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    PRIMARY KEY (kind, upstream_ref)
);

CREATE INDEX IF NOT EXISTS idx_ride_sources_activity ON ride_sources(activity_id);

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT id, 'intervals', id, COALESCE(created_at, 0) FROM activities WHERE id LIKE 'i%'
  AND id NOT LIKE 'local-%' AND id NOT LIKE 'src-%' AND id NOT LIKE 'demo-%';

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT id, 'intervals', intervals_id, COALESCE(created_at, 0) FROM activities
WHERE intervals_id IS NOT NULL AND intervals_id <> '';

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT id, 'garmin', substr(id, length('src-garmin-') + 1), COALESCE(created_at, 0)
FROM activities
WHERE substr(id, 1, length('src-garmin-')) = 'src-garmin-'
  AND CAST(substr(id, length('src-garmin-') + 1) AS INTEGER) > 0;

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT activity_id, 'file', lower(hex(sha256)), kept_at FROM ride_originals
WHERE source = 'file';

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT r.engine_activity_id, 'phone', r.engine_activity_id, r.created_at
FROM recordings r
WHERE r.engine_activity_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM activities a WHERE a.id = r.engine_activity_id);
