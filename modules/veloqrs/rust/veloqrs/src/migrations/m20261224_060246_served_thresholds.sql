-- The FTP, threshold heart rate and maximum heart rate intervals.icu named on
-- each ride it scored, one row per figure, dated by the ride and filed under
-- the sport its body names.
--
-- The thresholds of a day are dated by these figures. Each read used to
-- parse the body of every ride intervals.icu scored, so a heart rate zone on
-- the recording screen cost a pass over the whole library. Kept here, a read
-- is one index seek per sport of the family.
--
-- A row is held while the ride's figures are marked intervals.icu's and its
-- body names a sport and a positive number for the figure. The triggers below
-- follow every write to the body and to the mark, so no writer has to name
-- this table. A body that is not valid JSON holds no row.

CREATE TABLE IF NOT EXISTS served_thresholds (
    activity_id TEXT NOT NULL,
    field TEXT NOT NULL,
    sport TEXT NOT NULL,
    date INTEGER NOT NULL,
    value REAL NOT NULL,
    PRIMARY KEY (activity_id, field)
);

CREATE INDEX IF NOT EXISTS idx_served_thresholds_lookup
    ON served_thresholds (field, sport, date);

INSERT OR REPLACE INTO served_thresholds (activity_id, field, sport, date, value)
SELECT b.activity_id, f.field, json_extract(b.raw, '$.type'), b.date,
       json_extract(b.raw, '$.' || f.field)
FROM ride_parts p
JOIN activity_bodies b ON b.activity_id = p.activity_id
CROSS JOIN (SELECT 'icu_ftp' AS field UNION ALL SELECT 'lthr' UNION ALL SELECT 'athlete_max_hr') f
WHERE p.part = 'figures' AND p.origin = 'intervals'
  AND CASE WHEN json_valid(b.raw)
           THEN json_type(b.raw, '$.type') = 'text'
                AND json_type(b.raw, '$.' || f.field) IN ('integer', 'real')
                AND json_extract(b.raw, '$.' || f.field) > 0
           ELSE 0 END;

CREATE TRIGGER IF NOT EXISTS served_thresholds_body_inserted AFTER INSERT ON activity_bodies
BEGIN
    DELETE FROM served_thresholds WHERE activity_id = NEW.activity_id;
    INSERT OR REPLACE INTO served_thresholds (activity_id, field, sport, date, value)
    SELECT b.activity_id, f.field, json_extract(b.raw, '$.type'), b.date,
           json_extract(b.raw, '$.' || f.field)
    FROM activity_bodies b
    JOIN ride_parts p ON p.activity_id = b.activity_id
    CROSS JOIN (SELECT 'icu_ftp' AS field UNION ALL SELECT 'lthr' UNION ALL SELECT 'athlete_max_hr') f
    WHERE b.activity_id = NEW.activity_id AND p.part = 'figures' AND p.origin = 'intervals'
      AND CASE WHEN json_valid(b.raw)
               THEN json_type(b.raw, '$.type') = 'text'
                    AND json_type(b.raw, '$.' || f.field) IN ('integer', 'real')
                    AND json_extract(b.raw, '$.' || f.field) > 0
               ELSE 0 END;
END;

CREATE TRIGGER IF NOT EXISTS served_thresholds_body_changed
AFTER UPDATE OF activity_id, date, raw ON activity_bodies
BEGIN
    DELETE FROM served_thresholds WHERE activity_id IN (OLD.activity_id, NEW.activity_id);
    INSERT OR REPLACE INTO served_thresholds (activity_id, field, sport, date, value)
    SELECT b.activity_id, f.field, json_extract(b.raw, '$.type'), b.date,
           json_extract(b.raw, '$.' || f.field)
    FROM activity_bodies b
    JOIN ride_parts p ON p.activity_id = b.activity_id
    CROSS JOIN (SELECT 'icu_ftp' AS field UNION ALL SELECT 'lthr' UNION ALL SELECT 'athlete_max_hr') f
    WHERE b.activity_id = NEW.activity_id AND p.part = 'figures' AND p.origin = 'intervals'
      AND CASE WHEN json_valid(b.raw)
               THEN json_type(b.raw, '$.type') = 'text'
                    AND json_type(b.raw, '$.' || f.field) IN ('integer', 'real')
                    AND json_extract(b.raw, '$.' || f.field) > 0
               ELSE 0 END;
END;

CREATE TRIGGER IF NOT EXISTS served_thresholds_body_removed AFTER DELETE ON activity_bodies
BEGIN
    DELETE FROM served_thresholds WHERE activity_id = OLD.activity_id;
END;

CREATE TRIGGER IF NOT EXISTS served_thresholds_mark_inserted AFTER INSERT ON ride_parts
WHEN NEW.part = 'figures'
BEGIN
    DELETE FROM served_thresholds WHERE activity_id = NEW.activity_id;
    INSERT OR REPLACE INTO served_thresholds (activity_id, field, sport, date, value)
    SELECT b.activity_id, f.field, json_extract(b.raw, '$.type'), b.date,
           json_extract(b.raw, '$.' || f.field)
    FROM activity_bodies b
    JOIN ride_parts p ON p.activity_id = b.activity_id
    CROSS JOIN (SELECT 'icu_ftp' AS field UNION ALL SELECT 'lthr' UNION ALL SELECT 'athlete_max_hr') f
    WHERE b.activity_id = NEW.activity_id AND p.part = 'figures' AND p.origin = 'intervals'
      AND CASE WHEN json_valid(b.raw)
               THEN json_type(b.raw, '$.type') = 'text'
                    AND json_type(b.raw, '$.' || f.field) IN ('integer', 'real')
                    AND json_extract(b.raw, '$.' || f.field) > 0
               ELSE 0 END;
END;

CREATE TRIGGER IF NOT EXISTS served_thresholds_mark_changed
AFTER UPDATE OF activity_id, part, origin ON ride_parts
WHEN OLD.part = 'figures' OR NEW.part = 'figures'
BEGIN
    DELETE FROM served_thresholds WHERE activity_id IN (OLD.activity_id, NEW.activity_id);
    INSERT OR REPLACE INTO served_thresholds (activity_id, field, sport, date, value)
    SELECT b.activity_id, f.field, json_extract(b.raw, '$.type'), b.date,
           json_extract(b.raw, '$.' || f.field)
    FROM activity_bodies b
    JOIN ride_parts p ON p.activity_id = b.activity_id
    CROSS JOIN (SELECT 'icu_ftp' AS field UNION ALL SELECT 'lthr' UNION ALL SELECT 'athlete_max_hr') f
    WHERE b.activity_id IN (OLD.activity_id, NEW.activity_id)
      AND p.part = 'figures' AND p.origin = 'intervals'
      AND CASE WHEN json_valid(b.raw)
               THEN json_type(b.raw, '$.type') = 'text'
                    AND json_type(b.raw, '$.' || f.field) IN ('integer', 'real')
                    AND json_extract(b.raw, '$.' || f.field) > 0
               ELSE 0 END;
END;

CREATE TRIGGER IF NOT EXISTS served_thresholds_mark_removed AFTER DELETE ON ride_parts
WHEN OLD.part = 'figures'
BEGIN
    DELETE FROM served_thresholds WHERE activity_id = OLD.activity_id;
END;
