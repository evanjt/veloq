-- The instant a ride started, in Unix seconds, from the body's `start_date`
-- (UTC). `start_local` is a wall clock, so a file in UTC and a synced row in
-- the athlete's zone for one ride differ by the zone's offset; the two UTC
-- starts agree. A body with no `start_date` has none.
ALTER TABLE ride_identity ADD COLUMN start_utc INTEGER;

CREATE INDEX IF NOT EXISTS idx_ride_identity_start_utc
    ON ride_identity(start_utc) WHERE start_utc IS NOT NULL;

UPDATE ride_identity SET start_utc = (
    SELECT CASE WHEN json_valid(b.raw)
                THEN CAST(strftime('%s', json_extract(b.raw, '$.start_date')) AS INTEGER) END
    FROM activity_bodies b WHERE b.activity_id = ride_identity.activity_id
);

DROP TRIGGER IF EXISTS ride_identity_body_inserted;
DROP TRIGGER IF EXISTS ride_identity_body_changed;

CREATE TRIGGER ride_identity_body_inserted AFTER INSERT ON activity_bodies
BEGIN
    INSERT INTO ride_identity (activity_id, start_local, start_utc, sport)
    VALUES (NEW.activity_id, NEW.date,
            CASE WHEN json_valid(NEW.raw)
                 THEN CAST(strftime('%s', json_extract(NEW.raw, '$.start_date')) AS INTEGER) END,
            CASE WHEN json_valid(NEW.raw) THEN json_extract(NEW.raw, '$.type') END)
    ON CONFLICT(activity_id) DO UPDATE SET
        start_local = excluded.start_local, start_utc = excluded.start_utc,
        sport = excluded.sport;
END;

CREATE TRIGGER ride_identity_body_changed AFTER UPDATE OF date, raw ON activity_bodies
BEGIN
    INSERT INTO ride_identity (activity_id, start_local, start_utc, sport)
    VALUES (NEW.activity_id, NEW.date,
            CASE WHEN json_valid(NEW.raw)
                 THEN CAST(strftime('%s', json_extract(NEW.raw, '$.start_date')) AS INTEGER) END,
            CASE WHEN json_valid(NEW.raw) THEN json_extract(NEW.raw, '$.type') END)
    ON CONFLICT(activity_id) DO UPDATE SET
        start_local = excluded.start_local, start_utc = excluded.start_utc,
        sport = excluded.sport;
END;
