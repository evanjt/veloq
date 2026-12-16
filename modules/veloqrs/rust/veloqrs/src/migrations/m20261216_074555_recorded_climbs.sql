-- The climb total of an activity whose figure intervals.icu worked out again
-- from map heights, taken instead from what the device recorded.
--
-- A sync writes the body again with the figure as sent, so the recorded one is
-- kept here and laid over the body and the metrics row by the triggers below,
-- whichever writer stores them. The figure as sent stays in the body under
-- `intervals_elevation_gain`. A NULL gain is an activity with no recorded
-- elevation, which shows no climb. A body that does not say its elevation was
-- corrected is left as it is.
--
-- One row per settled activity. Empty on every library from before the table.
CREATE TABLE IF NOT EXISTS recorded_climbs (
    activity_id TEXT PRIMARY KEY,
    gain REAL,
    settled_at INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS recorded_climbs_body_inserted AFTER INSERT ON activity_bodies
WHEN json_valid(NEW.raw)
    AND EXISTS (SELECT 1 FROM recorded_climbs WHERE activity_id = NEW.activity_id)
BEGIN
    UPDATE activity_bodies SET raw = json_set(raw,
        '$.intervals_elevation_gain',
        CASE WHEN json_type(raw, '$.intervals_elevation_gain') IS NULL
             THEN json_extract(raw, '$.total_elevation_gain')
             ELSE json_extract(raw, '$.intervals_elevation_gain') END,
        '$.total_elevation_gain',
        (SELECT gain FROM recorded_climbs WHERE activity_id = NEW.activity_id))
    WHERE activity_id = NEW.activity_id
        AND json_extract(raw, '$.use_elevation_correction') = 1;
    UPDATE activity_metrics SET elevation_gain = COALESCE(
        (SELECT gain FROM recorded_climbs WHERE activity_id = NEW.activity_id), 0)
    WHERE activity_id = NEW.activity_id
        AND EXISTS (SELECT 1 FROM activity_bodies
                    WHERE activity_id = NEW.activity_id AND json_valid(raw)
                      AND json_extract(raw, '$.use_elevation_correction') = 1);
END;

CREATE TRIGGER IF NOT EXISTS recorded_climbs_body_changed AFTER UPDATE OF raw ON activity_bodies
WHEN json_valid(NEW.raw)
    AND EXISTS (SELECT 1 FROM recorded_climbs WHERE activity_id = NEW.activity_id)
BEGIN
    UPDATE activity_bodies SET raw = json_set(raw,
        '$.intervals_elevation_gain',
        CASE WHEN json_type(raw, '$.intervals_elevation_gain') IS NULL
             THEN json_extract(raw, '$.total_elevation_gain')
             ELSE json_extract(raw, '$.intervals_elevation_gain') END,
        '$.total_elevation_gain',
        (SELECT gain FROM recorded_climbs WHERE activity_id = NEW.activity_id))
    WHERE activity_id = NEW.activity_id
        AND json_extract(raw, '$.use_elevation_correction') = 1;
    UPDATE activity_metrics SET elevation_gain = COALESCE(
        (SELECT gain FROM recorded_climbs WHERE activity_id = NEW.activity_id), 0)
    WHERE activity_id = NEW.activity_id
        AND EXISTS (SELECT 1 FROM activity_bodies
                    WHERE activity_id = NEW.activity_id AND json_valid(raw)
                      AND json_extract(raw, '$.use_elevation_correction') = 1);
END;

CREATE TRIGGER IF NOT EXISTS recorded_climbs_metrics_inserted AFTER INSERT ON activity_metrics
WHEN EXISTS (SELECT 1 FROM recorded_climbs WHERE activity_id = NEW.activity_id)
BEGIN
    UPDATE activity_metrics SET elevation_gain = COALESCE(
        (SELECT gain FROM recorded_climbs WHERE activity_id = NEW.activity_id), 0)
    WHERE activity_id = NEW.activity_id
        AND EXISTS (SELECT 1 FROM activity_bodies
                    WHERE activity_id = NEW.activity_id AND json_valid(raw)
                      AND json_extract(raw, '$.use_elevation_correction') = 1);
END;
