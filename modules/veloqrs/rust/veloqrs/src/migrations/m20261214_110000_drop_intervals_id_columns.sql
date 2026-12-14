-- The intervals.icu link of a ride lives in `ride_sources`, which a track or a
-- body leaving the library does not take with it. The two columns that
-- mirrored it, and the triggers that copied their writes, go. Links the
-- triggers have not carried yet are recorded first, so no ride loses one.
INSERT OR IGNORE INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
SELECT id, 'intervals',
       COALESCE((SELECT ls.account_ref FROM library_sources ls WHERE ls.kind = 'intervals'), ''),
       intervals_id, COALESCE(created_at, 0) FROM activities
WHERE intervals_id IS NOT NULL AND intervals_id <> '';

INSERT OR IGNORE INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
SELECT activity_id, 'intervals',
       COALESCE((SELECT ls.account_ref FROM library_sources ls WHERE ls.kind = 'intervals'), ''),
       intervals_id, COALESCE(updated_at, 0) FROM activity_bodies
WHERE intervals_id IS NOT NULL AND intervals_id <> '';

DROP TRIGGER IF EXISTS ride_sources_follow_activity_insert;
DROP TRIGGER IF EXISTS ride_sources_follow_activity_link;
DROP TRIGGER IF EXISTS ride_sources_follow_body_insert;
DROP TRIGGER IF EXISTS ride_sources_follow_body_link;

DROP INDEX IF EXISTS idx_activities_intervals_id;
DROP INDEX IF EXISTS idx_activity_bodies_intervals_id;

ALTER TABLE activities DROP COLUMN intervals_id;
ALTER TABLE activity_bodies DROP COLUMN intervals_id;
