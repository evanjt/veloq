-- Three figures the routes screen is drawn over were each a fold over the
-- library: the steepest and gentlest route, read from every representative's
-- stored body; the sports the filter chips offer, ordered by a count over
-- every activity; and the retired sections, found by grouping the whole
-- section ledger. Each is now a lookup.

-- A route's climb per kilometre, from its representative's stored body by the
-- feed's climb rule, and none under a kilometre, where the figure means
-- nothing. A body that is not JSON gives no row, so no figure.
ALTER TABLE route_catalogue_figures ADD COLUMN climb_per_km REAL;
CREATE INDEX IF NOT EXISTS idx_route_figures_climb_per_km ON route_catalogue_figures(climb_per_km)
    WHERE climb_per_km IS NOT NULL;

-- A body write finds the routes it represents without reading every route.
CREATE INDEX IF NOT EXISTS idx_route_groups_representative ON route_groups(representative_id);

CREATE VIEW IF NOT EXISTS route_climb_of AS
SELECT g.id AS route_id,
       CASE WHEN CAST(json_extract(b.raw, '$.distance') AS REAL) >= 1000.0
            THEN (CASE WHEN CAST(json_extract(b.raw, '$.total_elevation_gain') AS REAL) IS NULL
                       THEN NULL
                       WHEN CAST(json_extract(b.raw, '$.total_elevation_gain') AS REAL) = 0
                            AND NOT EXISTS (SELECT 1 FROM json_each(b.raw, '$.stream_types')
                                            WHERE value = 'altitude')
                       THEN NULL
                       ELSE CAST(json_extract(b.raw, '$.total_elevation_gain') AS REAL) END)
                 / (CAST(json_extract(b.raw, '$.distance') AS REAL) / 1000.0)
       END AS climb_per_km
FROM route_groups g
JOIN activity_bodies b ON b.activity_id = g.representative_id
WHERE json_valid(b.raw);

UPDATE route_catalogue_figures
SET climb_per_km = (SELECT c.climb_per_km FROM route_climb_of c
                    WHERE c.route_id = route_catalogue_figures.route_id);

-- Every write of a route's figures row writes it whole, so the climb is set
-- as the row lands, whichever change to the route wrote it.
CREATE TRIGGER IF NOT EXISTS route_figures_climb_ai AFTER INSERT ON route_catalogue_figures
BEGIN
    UPDATE route_catalogue_figures
    SET climb_per_km = (SELECT c.climb_per_km FROM route_climb_of c WHERE c.route_id = NEW.route_id)
    WHERE route_id = NEW.route_id;
END;

-- A representative's body is stored, rewritten or removed.
CREATE TRIGGER IF NOT EXISTS route_figures_body_ai AFTER INSERT ON activity_bodies
BEGIN
    UPDATE route_catalogue_figures
    SET climb_per_km = (SELECT c.climb_per_km FROM route_climb_of c
                        WHERE c.route_id = route_catalogue_figures.route_id)
    WHERE route_id IN (SELECT id FROM route_groups WHERE representative_id = NEW.activity_id);
END;

CREATE TRIGGER IF NOT EXISTS route_figures_body_au AFTER UPDATE OF activity_id, raw ON activity_bodies
WHEN NEW.activity_id IS NOT OLD.activity_id OR NEW.raw IS NOT OLD.raw
BEGIN
    UPDATE route_catalogue_figures
    SET climb_per_km = (SELECT c.climb_per_km FROM route_climb_of c
                        WHERE c.route_id = route_catalogue_figures.route_id)
    WHERE route_id IN (SELECT id FROM route_groups
                       WHERE representative_id = NEW.activity_id
                          OR representative_id = OLD.activity_id);
END;

CREATE TRIGGER IF NOT EXISTS route_figures_body_ad AFTER DELETE ON activity_bodies
BEGIN
    UPDATE route_catalogue_figures
    SET climb_per_km = (SELECT c.climb_per_km FROM route_climb_of c
                        WHERE c.route_id = route_catalogue_figures.route_id)
    WHERE route_id IN (SELECT id FROM route_groups WHERE representative_id = OLD.activity_id);
END;

-- Each activity's sport, and how many activities each sport holds. Writers
-- replace a metrics row, which fires no delete, so the sport a row held is
-- read from the copy here: the copy is upserted, and its own triggers see the
-- sport it moves from.
CREATE TABLE IF NOT EXISTS activity_sports (
    activity_id TEXT PRIMARY KEY,
    sport_type TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS sport_activity_counts (
    sport_type TEXT PRIMARY KEY,
    n INTEGER NOT NULL
) WITHOUT ROWID;

INSERT OR IGNORE INTO activity_sports (activity_id, sport_type)
SELECT activity_id, sport_type FROM activity_metrics
WHERE activity_id IS NOT NULL AND sport_type IS NOT NULL;

INSERT OR REPLACE INTO sport_activity_counts (sport_type, n)
SELECT sport_type, COUNT(*) FROM activity_sports GROUP BY sport_type;

CREATE TRIGGER IF NOT EXISTS activity_sports_metrics_ai AFTER INSERT ON activity_metrics
WHEN NEW.activity_id IS NOT NULL AND NEW.sport_type IS NOT NULL
BEGIN
    INSERT INTO activity_sports (activity_id, sport_type) VALUES (NEW.activity_id, NEW.sport_type)
    ON CONFLICT(activity_id) DO UPDATE SET sport_type = excluded.sport_type;
END;

CREATE TRIGGER IF NOT EXISTS activity_sports_metrics_au
AFTER UPDATE OF activity_id, sport_type ON activity_metrics
WHEN NEW.activity_id IS NOT OLD.activity_id OR NEW.sport_type IS NOT OLD.sport_type
BEGIN
    DELETE FROM activity_sports
    WHERE activity_id = OLD.activity_id AND OLD.activity_id IS NOT NEW.activity_id;
    INSERT INTO activity_sports (activity_id, sport_type)
    SELECT NEW.activity_id, NEW.sport_type
    WHERE NEW.activity_id IS NOT NULL AND NEW.sport_type IS NOT NULL
    ON CONFLICT(activity_id) DO UPDATE SET sport_type = excluded.sport_type;
END;

CREATE TRIGGER IF NOT EXISTS activity_sports_metrics_ad AFTER DELETE ON activity_metrics
BEGIN
    DELETE FROM activity_sports WHERE activity_id = OLD.activity_id;
END;

CREATE TRIGGER IF NOT EXISTS sport_activity_counts_ai AFTER INSERT ON activity_sports
BEGIN
    INSERT INTO sport_activity_counts (sport_type, n) VALUES (NEW.sport_type, 1)
    ON CONFLICT(sport_type) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS sport_activity_counts_au AFTER UPDATE OF sport_type ON activity_sports
WHEN NEW.sport_type IS NOT OLD.sport_type
BEGIN
    UPDATE sport_activity_counts SET n = n - 1 WHERE sport_type = OLD.sport_type;
    DELETE FROM sport_activity_counts WHERE sport_type = OLD.sport_type AND n <= 0;
    INSERT INTO sport_activity_counts (sport_type, n) VALUES (NEW.sport_type, 1)
    ON CONFLICT(sport_type) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS sport_activity_counts_ad AFTER DELETE ON activity_sports
BEGIN
    UPDATE sport_activity_counts SET n = n - 1 WHERE sport_type = OLD.sport_type;
    DELETE FROM sport_activity_counts WHERE sport_type = OLD.sport_type AND n <= 0;
END;

-- A section's departures from the catalogue, so the retired sections are
-- found from them and not by grouping every row of the ledger.
CREATE INDEX IF NOT EXISTS idx_section_history_departure ON section_history(section_id, id)
    WHERE kind IN ('dissolved', 'merged', 'superseded');
