-- The name, sport, description and effort the athlete set on an activity.
--
-- A source writes an activity's body again on every sync, so the athlete's
-- word is kept here and laid over the body by the triggers below, whichever
-- writer stores it. A NULL field is the source's value. The `source_` columns
-- are what the source last said, so clearing a field puts its value back
-- without a fetch; a body written back unchanged, with the athlete's value on
-- it, leaves them as they were.
--
-- A ride is matched on the sport its source gave it, so the triggers put
-- that sport back on `ride_identity` and another copy of the ride still finds
-- this row after the athlete changed the sport.
--
-- One row per edited activity. Empty on every library from before the table.
CREATE TABLE IF NOT EXISTS activity_edits (
    activity_id TEXT PRIMARY KEY,
    name TEXT,
    sport TEXT,
    description TEXT,
    rpe INTEGER,
    edited_at INTEGER NOT NULL,
    source_name TEXT,
    source_sport TEXT,
    source_description TEXT,
    source_rpe NUMERIC
);

CREATE TRIGGER IF NOT EXISTS activity_edits_body_inserted AFTER INSERT ON activity_bodies
WHEN json_valid(NEW.raw)
    AND EXISTS (SELECT 1 FROM activity_edits WHERE activity_id = NEW.activity_id)
BEGIN
    UPDATE activity_edits SET
        source_name = CASE WHEN name IS NOT NULL
                            AND json_extract(NEW.raw, '$.name') IS name
                       THEN source_name ELSE json_extract(NEW.raw, '$.name') END,
        source_sport = CASE WHEN sport IS NOT NULL
                             AND json_extract(NEW.raw, '$.type') IS sport
                        THEN source_sport ELSE json_extract(NEW.raw, '$.type') END,
        source_description = CASE WHEN description IS NOT NULL
                                   AND json_extract(NEW.raw, '$.description') IS description
                              THEN source_description
                              ELSE json_extract(NEW.raw, '$.description') END,
        source_rpe = CASE WHEN rpe IS NOT NULL
                           AND json_extract(NEW.raw, '$.icu_rpe') = rpe
                      THEN source_rpe ELSE json_extract(NEW.raw, '$.icu_rpe') END
    WHERE activity_id = NEW.activity_id;
    UPDATE activity_bodies SET raw = (
        SELECT json_patch(NEW.raw, json_object(
            'name', COALESCE(e.name, json_extract(NEW.raw, '$.name')),
            'type', COALESCE(e.sport, json_extract(NEW.raw, '$.type')),
            'description', COALESCE(e.description, json_extract(NEW.raw, '$.description')),
            'icu_rpe', COALESCE(e.rpe, json_extract(NEW.raw, '$.icu_rpe'))))
        FROM activity_edits e WHERE e.activity_id = NEW.activity_id)
    WHERE activity_id = NEW.activity_id;
    UPDATE ride_identity SET sport = (
        SELECT source_sport FROM activity_edits WHERE activity_id = NEW.activity_id)
    WHERE activity_id = NEW.activity_id;
END;

CREATE TRIGGER IF NOT EXISTS activity_edits_body_changed AFTER UPDATE OF raw ON activity_bodies
WHEN json_valid(NEW.raw)
    AND EXISTS (SELECT 1 FROM activity_edits WHERE activity_id = NEW.activity_id)
BEGIN
    UPDATE activity_edits SET
        source_name = CASE WHEN name IS NOT NULL
                            AND json_extract(NEW.raw, '$.name') IS name
                       THEN source_name ELSE json_extract(NEW.raw, '$.name') END,
        source_sport = CASE WHEN sport IS NOT NULL
                             AND json_extract(NEW.raw, '$.type') IS sport
                        THEN source_sport ELSE json_extract(NEW.raw, '$.type') END,
        source_description = CASE WHEN description IS NOT NULL
                                   AND json_extract(NEW.raw, '$.description') IS description
                              THEN source_description
                              ELSE json_extract(NEW.raw, '$.description') END,
        source_rpe = CASE WHEN rpe IS NOT NULL
                           AND json_extract(NEW.raw, '$.icu_rpe') = rpe
                      THEN source_rpe ELSE json_extract(NEW.raw, '$.icu_rpe') END
    WHERE activity_id = NEW.activity_id;
    UPDATE activity_bodies SET raw = (
        SELECT json_patch(NEW.raw, json_object(
            'name', COALESCE(e.name, json_extract(NEW.raw, '$.name')),
            'type', COALESCE(e.sport, json_extract(NEW.raw, '$.type')),
            'description', COALESCE(e.description, json_extract(NEW.raw, '$.description')),
            'icu_rpe', COALESCE(e.rpe, json_extract(NEW.raw, '$.icu_rpe'))))
        FROM activity_edits e WHERE e.activity_id = NEW.activity_id)
    WHERE activity_id = NEW.activity_id;
    UPDATE ride_identity SET sport = (
        SELECT source_sport FROM activity_edits WHERE activity_id = NEW.activity_id)
    WHERE activity_id = NEW.activity_id;
END;

CREATE TRIGGER IF NOT EXISTS activity_edits_metrics_inserted AFTER INSERT ON activity_metrics
WHEN EXISTS (SELECT 1 FROM activity_edits
             WHERE activity_id = NEW.activity_id AND (name IS NOT NULL OR sport IS NOT NULL))
BEGIN
    UPDATE activity_metrics SET
        name = COALESCE((SELECT name FROM activity_edits WHERE activity_id = NEW.activity_id),
                        name),
        sport_type = COALESCE((SELECT sport FROM activity_edits
                               WHERE activity_id = NEW.activity_id), sport_type)
    WHERE activity_id = NEW.activity_id;
END;

CREATE TRIGGER IF NOT EXISTS activity_edits_metrics_changed AFTER UPDATE OF name, sport_type ON activity_metrics
WHEN EXISTS (SELECT 1 FROM activity_edits
             WHERE activity_id = NEW.activity_id AND (name IS NOT NULL OR sport IS NOT NULL))
BEGIN
    UPDATE activity_metrics SET
        name = COALESCE((SELECT name FROM activity_edits WHERE activity_id = NEW.activity_id),
                        name),
        sport_type = COALESCE((SELECT sport FROM activity_edits
                               WHERE activity_id = NEW.activity_id), sport_type)
    WHERE activity_id = NEW.activity_id;
END;

CREATE TRIGGER IF NOT EXISTS activity_edits_track_named AFTER UPDATE OF name ON activities
WHEN EXISTS (SELECT 1 FROM activity_edits WHERE activity_id = NEW.id AND name IS NOT NULL)
BEGIN
    UPDATE activities SET name = (SELECT name FROM activity_edits WHERE activity_id = NEW.id)
    WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_edits_ai AFTER INSERT ON activity_edits
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_edits_au AFTER UPDATE ON activity_edits
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_edits_ad AFTER DELETE ON activity_edits
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

