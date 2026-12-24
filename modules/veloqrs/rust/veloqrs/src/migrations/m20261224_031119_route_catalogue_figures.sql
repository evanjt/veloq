-- The routes list is drawn over the shortest and longest route, the quickest
-- and slowest usual time and the sports routes were ridden in. Each is a fold
-- over every route's attempts, so the read grew with the library. These tables
-- hold each route's own figures and triggers on the tables they come from keep
-- them, so the read is a lookup through an index.

-- Which activities are in each route, from the stored list, so a change to one
-- activity finds its routes without reading every route.
CREATE TABLE IF NOT EXISTS route_members (
    route_id TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    PRIMARY KEY (route_id, activity_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_route_members_activity ON route_members(activity_id, route_id);

-- A route's usual time (the median moving time of its counted attempts) and
-- the length of its representative.
CREATE TABLE IF NOT EXISTS route_catalogue_figures (
    route_id TEXT PRIMARY KEY,
    usual_time_s REAL,
    length_m REAL
);
CREATE INDEX IF NOT EXISTS idx_route_figures_usual_time ON route_catalogue_figures(usual_time_s)
    WHERE usual_time_s IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_route_figures_length ON route_catalogue_figures(length_m)
    WHERE length_m IS NOT NULL;

-- The sports a route's counted attempts were in.
CREATE TABLE IF NOT EXISTS route_counted_sports (
    sport_type TEXT NOT NULL,
    route_id TEXT NOT NULL,
    PRIMARY KEY (sport_type, route_id)
) WITHOUT ROWID;

-- A counted attempt is a member with a moving time that is not excluded from
-- the route.
CREATE VIEW IF NOT EXISTS route_figures_of AS
SELECT g.id AS route_id,
       (SELECT AVG(t) FROM (
            SELECT m.moving_time AS t,
                   ROW_NUMBER() OVER (ORDER BY m.moving_time) AS p,
                   COUNT(*) OVER () AS n
            FROM route_members rm
            JOIN activity_metrics m ON m.activity_id = rm.activity_id AND m.moving_time > 0
            WHERE rm.route_id = g.id
              AND NOT EXISTS (SELECT 1 FROM activity_matches x
                              WHERE x.route_id = g.id AND x.activity_id = rm.activity_id
                                AND x.excluded = 1))
        WHERE p IN ((n + 1) / 2, (n + 2) / 2)) AS usual_time_s,
       (SELECT m.distance FROM activity_metrics m
        WHERE m.activity_id = g.representative_id AND m.distance > 0) AS length_m
FROM route_groups g;

CREATE VIEW IF NOT EXISTS route_sports_of AS
SELECT DISTINCT rm.route_id AS route_id, m.sport_type AS sport_type
FROM route_members rm
JOIN activity_metrics m ON m.activity_id = rm.activity_id AND m.moving_time > 0
WHERE NOT EXISTS (SELECT 1 FROM activity_matches x
                  WHERE x.route_id = rm.route_id AND x.activity_id = rm.activity_id
                    AND x.excluded = 1);

-- Fill from what the library holds.
INSERT OR IGNORE INTO route_members (route_id, activity_id)
SELECT g.id, j.value
FROM route_groups g,
     json_each(CASE WHEN json_valid(g.activity_ids) THEN g.activity_ids ELSE '[]' END) j;

INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
SELECT route_id, usual_time_s, length_m FROM route_figures_of;

INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
SELECT sport_type, route_id FROM route_sports_of;

-- A route is added.
CREATE TRIGGER IF NOT EXISTS route_figures_group_ai AFTER INSERT ON route_groups
BEGIN
    DELETE FROM route_members WHERE route_id = NEW.id;
    INSERT OR IGNORE INTO route_members (route_id, activity_id)
    SELECT NEW.id, j.value
    FROM json_each(CASE WHEN json_valid(NEW.activity_ids) THEN NEW.activity_ids ELSE '[]' END) j;
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of WHERE route_id = NEW.id;
    DELETE FROM route_counted_sports WHERE route_id = NEW.id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of WHERE route_id = NEW.id;
END;

-- A route's members, its representative or its id change.
CREATE TRIGGER IF NOT EXISTS route_figures_group_au
AFTER UPDATE OF id, activity_ids, representative_id ON route_groups
WHEN NEW.id IS NOT OLD.id OR NEW.activity_ids IS NOT OLD.activity_ids
     OR NEW.representative_id IS NOT OLD.representative_id
BEGIN
    DELETE FROM route_members WHERE route_id = OLD.id OR route_id = NEW.id;
    DELETE FROM route_catalogue_figures WHERE route_id = OLD.id OR route_id = NEW.id;
    DELETE FROM route_counted_sports WHERE route_id = OLD.id OR route_id = NEW.id;
    INSERT OR IGNORE INTO route_members (route_id, activity_id)
    SELECT NEW.id, j.value
    FROM json_each(CASE WHEN json_valid(NEW.activity_ids) THEN NEW.activity_ids ELSE '[]' END) j;
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of WHERE route_id = NEW.id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of WHERE route_id = NEW.id;
END;

-- A route is removed.
CREATE TRIGGER IF NOT EXISTS route_figures_group_ad AFTER DELETE ON route_groups
BEGIN
    DELETE FROM route_members WHERE route_id = OLD.id;
    DELETE FROM route_catalogue_figures WHERE route_id = OLD.id;
    DELETE FROM route_counted_sports WHERE route_id = OLD.id;
END;

-- An attempt is excluded from a route, or let back in.
CREATE TRIGGER IF NOT EXISTS route_figures_match_ai AFTER INSERT ON activity_matches
WHEN NEW.excluded = 1
BEGIN
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of WHERE route_id = NEW.route_id;
    DELETE FROM route_counted_sports WHERE route_id = NEW.route_id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of WHERE route_id = NEW.route_id;
END;

CREATE TRIGGER IF NOT EXISTS route_figures_match_au
AFTER UPDATE OF excluded, route_id, activity_id ON activity_matches
WHEN NEW.excluded IS NOT OLD.excluded OR NEW.route_id IS NOT OLD.route_id
     OR NEW.activity_id IS NOT OLD.activity_id
BEGIN
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of
    WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
    DELETE FROM route_counted_sports WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of
    WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
END;

CREATE TRIGGER IF NOT EXISTS route_figures_match_ad AFTER DELETE ON activity_matches
WHEN OLD.excluded = 1
BEGIN
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of WHERE route_id = OLD.route_id;
    DELETE FROM route_counted_sports WHERE route_id = OLD.route_id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of WHERE route_id = OLD.route_id;
END;

-- An attempt's time, distance or sport is written, or its metrics removed.
CREATE TRIGGER IF NOT EXISTS route_figures_metrics_ai AFTER INSERT ON activity_metrics
BEGIN
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of
    WHERE route_id IN (SELECT route_id FROM route_members WHERE activity_id = NEW.activity_id);
    DELETE FROM route_counted_sports
    WHERE route_id IN (SELECT route_id FROM route_members WHERE activity_id = NEW.activity_id);
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of
    WHERE route_id IN (SELECT route_id FROM route_members WHERE activity_id = NEW.activity_id);
END;

CREATE TRIGGER IF NOT EXISTS route_figures_metrics_au
AFTER UPDATE OF activity_id, moving_time, distance, sport_type ON activity_metrics
WHEN NEW.activity_id IS NOT OLD.activity_id OR NEW.moving_time IS NOT OLD.moving_time
     OR NEW.distance IS NOT OLD.distance OR NEW.sport_type IS NOT OLD.sport_type
BEGIN
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of
    WHERE route_id IN (SELECT route_id FROM route_members
                       WHERE activity_id = NEW.activity_id OR activity_id = OLD.activity_id);
    DELETE FROM route_counted_sports
    WHERE route_id IN (SELECT route_id FROM route_members
                       WHERE activity_id = NEW.activity_id OR activity_id = OLD.activity_id);
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of
    WHERE route_id IN (SELECT route_id FROM route_members
                       WHERE activity_id = NEW.activity_id OR activity_id = OLD.activity_id);
END;

CREATE TRIGGER IF NOT EXISTS route_figures_metrics_ad AFTER DELETE ON activity_metrics
BEGIN
    INSERT OR REPLACE INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of
    WHERE route_id IN (SELECT route_id FROM route_members WHERE activity_id = OLD.activity_id);
    DELETE FROM route_counted_sports
    WHERE route_id IN (SELECT route_id FROM route_members WHERE activity_id = OLD.activity_id);
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of
    WHERE route_id IN (SELECT route_id FROM route_members WHERE activity_id = OLD.activity_id);
END;
