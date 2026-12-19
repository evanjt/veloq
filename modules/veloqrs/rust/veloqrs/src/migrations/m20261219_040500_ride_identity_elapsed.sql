-- The seconds a ride lasted on the clock, from the body's `elapsed_time`,
-- which tells two rides that started together apart when both hold one sport
-- family. A body with no `elapsed_time` has none.
ALTER TABLE ride_identity ADD COLUMN elapsed_secs INTEGER;

UPDATE ride_identity SET elapsed_secs = (
    SELECT CASE WHEN json_valid(b.raw)
                THEN CAST(json_extract(b.raw, '$.elapsed_time') AS INTEGER) END
    FROM activity_bodies b WHERE b.activity_id = ride_identity.activity_id
);

DROP TRIGGER IF EXISTS ride_identity_body_inserted;
DROP TRIGGER IF EXISTS ride_identity_body_changed;

CREATE TRIGGER ride_identity_body_inserted AFTER INSERT ON activity_bodies
BEGIN
    INSERT INTO ride_identity (activity_id, start_local, start_utc, sport, elapsed_secs)
    VALUES (NEW.activity_id, NEW.date,
            CASE WHEN json_valid(NEW.raw)
                 THEN CAST(strftime('%s', json_extract(NEW.raw, '$.start_date')) AS INTEGER) END,
            CASE WHEN json_valid(NEW.raw) THEN json_extract(NEW.raw, '$.type') END,
            CASE WHEN json_valid(NEW.raw)
                 THEN CAST(json_extract(NEW.raw, '$.elapsed_time') AS INTEGER) END)
    ON CONFLICT(activity_id) DO UPDATE SET
        start_local = excluded.start_local, start_utc = excluded.start_utc,
        sport = excluded.sport, elapsed_secs = excluded.elapsed_secs;
END;

CREATE TRIGGER ride_identity_body_changed AFTER UPDATE OF date, raw ON activity_bodies
BEGIN
    INSERT INTO ride_identity (activity_id, start_local, start_utc, sport, elapsed_secs)
    VALUES (NEW.activity_id, NEW.date,
            CASE WHEN json_valid(NEW.raw)
                 THEN CAST(strftime('%s', json_extract(NEW.raw, '$.start_date')) AS INTEGER) END,
            CASE WHEN json_valid(NEW.raw) THEN json_extract(NEW.raw, '$.type') END,
            CASE WHEN json_valid(NEW.raw)
                 THEN CAST(json_extract(NEW.raw, '$.elapsed_time') AS INTEGER) END)
    ON CONFLICT(activity_id) DO UPDATE SET
        start_local = excluded.start_local, start_utc = excluded.start_utc,
        sport = excluded.sport, elapsed_secs = excluded.elapsed_secs;
END;
