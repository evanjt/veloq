-- A route's stored usual time, which the routes filter range is drawn over,
-- was the median of every timed attempt not taken out of the route, while the
-- row and the filter count only full matches inside the distance band of
-- their sport and direction. The figure is now read by the row's rule, and a
-- change to a match's direction refreshes it.

-- The counted attempts are the timed ones with a distance and a sport, not
-- taken out of the route and not a partial match. They are bucketed by sport
-- and direction (a missing or unknown direction is the same direction), and
-- each bucket keeps the attempts within its band of the bucket's median
-- distance: five per cent for cycling and running, ten for every other sport.
-- The usual time is the median moving time of what is kept.
DROP VIEW IF EXISTS route_figures_of;
CREATE VIEW route_figures_of AS
SELECT g.id AS route_id,
       (SELECT AVG(t) FROM (
            SELECT t,
                   ROW_NUMBER() OVER (ORDER BY t) AS p,
                   COUNT(*) OVER () AS n
            FROM (
                SELECT t, d, band,
                       AVG(CASE WHEN q IN ((k + 1) / 2, (k + 2) / 2) THEN d END)
                           OVER (PARTITION BY sport, dir) AS centre
                FROM (
                    SELECT t, d, band, sport, dir,
                           ROW_NUMBER() OVER (PARTITION BY sport, dir ORDER BY d) AS q,
                           COUNT(*) OVER (PARTITION BY sport, dir) AS k
                    FROM (
                        SELECT m.moving_time AS t,
                               m.distance AS d,
                               m.sport_type AS sport,
                               CASE WHEN LOWER(x.direction) = 'reverse' THEN 'reverse'
                                    ELSE 'same' END AS dir,
                               CASE WHEN m.sport_type IN (
                                         'Ride', 'VirtualRide', 'MountainBikeRide',
                                         'GravelRide', 'EBikeRide', 'EMountainBikeRide',
                                         'TrackRide', 'Cyclocross', 'Handcycle', 'Velomobile',
                                         'Run', 'VirtualRun', 'TrailRun', 'Treadmill')
                                    THEN 0.05 ELSE 0.10 END AS band
                        FROM route_members rm
                        JOIN activity_metrics m ON m.activity_id = rm.activity_id
                             AND m.moving_time > 0 AND m.distance > 0
                             AND m.sport_type IS NOT NULL AND m.date IS NOT NULL
                        LEFT JOIN activity_matches x ON x.route_id = rm.route_id
                             AND x.activity_id = rm.activity_id
                        WHERE rm.route_id = g.id
                          AND x.excluded IS NOT 1
                          AND (x.direction IS NULL OR LOWER(x.direction) <> 'partial'))))
            WHERE ABS(d - centre) <= band * centre)
        WHERE p IN ((n + 1) / 2, (n + 2) / 2)) AS usual_time_s,
       (SELECT m.distance FROM activity_metrics m
        WHERE m.activity_id = g.representative_id AND m.distance > 0) AS length_m
FROM route_groups g;

UPDATE route_catalogue_figures
SET usual_time_s = (SELECT f.usual_time_s FROM route_figures_of f
                    WHERE f.route_id = route_catalogue_figures.route_id);

-- A match's direction now moves an attempt between buckets or out of the
-- count, so a match that is reversed or partial refreshes the route as well
-- as one taken out. The row is removed and written again, not replaced: the
-- conflict clause of the write that fires a trigger overrides the trigger's
-- own, so a replace under an `INSERT OR IGNORE` would keep the stale row.
DROP TRIGGER IF EXISTS route_figures_match_ai;
CREATE TRIGGER route_figures_match_ai AFTER INSERT ON activity_matches
WHEN NEW.excluded = 1 OR LOWER(NEW.direction) IN ('reverse', 'partial')
BEGIN
    DELETE FROM route_catalogue_figures WHERE route_id = NEW.route_id;
    INSERT INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of WHERE route_id = NEW.route_id;
    DELETE FROM route_counted_sports WHERE route_id = NEW.route_id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of WHERE route_id = NEW.route_id;
END;

DROP TRIGGER IF EXISTS route_figures_match_au;
CREATE TRIGGER route_figures_match_au
AFTER UPDATE OF excluded, route_id, activity_id, direction ON activity_matches
WHEN NEW.excluded IS NOT OLD.excluded OR NEW.route_id IS NOT OLD.route_id
     OR NEW.activity_id IS NOT OLD.activity_id
     OR LOWER(NEW.direction) IS NOT LOWER(OLD.direction)
BEGIN
    DELETE FROM route_catalogue_figures WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
    INSERT INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of
    WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
    DELETE FROM route_counted_sports WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of
    WHERE route_id = NEW.route_id OR route_id = OLD.route_id;
END;

DROP TRIGGER IF EXISTS route_figures_match_ad;
CREATE TRIGGER route_figures_match_ad AFTER DELETE ON activity_matches
WHEN OLD.excluded = 1 OR LOWER(OLD.direction) IN ('reverse', 'partial')
BEGIN
    DELETE FROM route_catalogue_figures WHERE route_id = OLD.route_id;
    INSERT INTO route_catalogue_figures (route_id, usual_time_s, length_m)
    SELECT route_id, usual_time_s, length_m FROM route_figures_of WHERE route_id = OLD.route_id;
    DELETE FROM route_counted_sports WHERE route_id = OLD.route_id;
    INSERT OR IGNORE INTO route_counted_sports (sport_type, route_id)
    SELECT sport_type, route_id FROM route_sports_of WHERE route_id = OLD.route_id;
END;
