-- The intervals.icu link of a ride is a `ride_sources` row of kind 'intervals',
-- whichever table holds the ride's row. The columns stay as a cache that these
-- triggers follow, so a write to either column records the holder and a track
-- or body leaving the library does not take the link with it. The triggers
-- test for a held id rather than ignore a conflict, because an outer upsert
-- overrides a trigger's own conflict clause. The holder is dated from the row
-- it follows, so a restore that writes the row writes the same date.
INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT id, 'intervals', intervals_id, COALESCE(created_at, 0) FROM activities
WHERE intervals_id IS NOT NULL AND intervals_id <> '';

INSERT OR IGNORE INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
SELECT activity_id, 'intervals', intervals_id, COALESCE(updated_at, 0) FROM activity_bodies
WHERE intervals_id IS NOT NULL AND intervals_id <> '';

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_activity_insert
AFTER INSERT ON activities
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
    SELECT NEW.id, 'intervals', NEW.intervals_id, COALESCE(NEW.created_at, 0)
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND upstream_ref = NEW.intervals_id);
END;

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_activity_link
AFTER UPDATE OF intervals_id ON activities
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
    SELECT NEW.id, 'intervals', NEW.intervals_id, COALESCE(NEW.created_at, 0)
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND upstream_ref = NEW.intervals_id);
END;

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_body_insert
AFTER INSERT ON activity_bodies
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
    SELECT NEW.activity_id, 'intervals', NEW.intervals_id, COALESCE(NEW.updated_at, 0)
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND upstream_ref = NEW.intervals_id);
END;

CREATE TRIGGER IF NOT EXISTS ride_sources_follow_body_link
AFTER UPDATE OF intervals_id ON activity_bodies
WHEN NEW.intervals_id IS NOT NULL AND NEW.intervals_id <> ''
BEGIN
    INSERT INTO ride_sources (activity_id, kind, upstream_ref, first_seen)
    SELECT NEW.activity_id, 'intervals', NEW.intervals_id, COALESCE(NEW.updated_at, 0)
    WHERE NOT EXISTS (SELECT 1 FROM ride_sources
                      WHERE kind = 'intervals' AND upstream_ref = NEW.intervals_id);
END;
