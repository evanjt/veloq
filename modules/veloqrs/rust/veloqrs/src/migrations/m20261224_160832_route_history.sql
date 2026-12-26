-- What happened to a route: it formed, activities joined or left, it took in
-- another route or merged into one, a route split off it, it dissolved, or its
-- reference moved. One row per kind, route and run, written in the
-- transaction that wrote the catalogue, so a regroup rolled back leaves no
-- row.
--
-- The rows outlive the route they name, so nothing keys them to
-- `route_groups`. `details` holds the activities the change moved in and out,
-- the other routes it names, the member count, the reference and its length,
-- and the typed name, each before and after. `run_key` names the run that
-- wrote the row, and is null for a row written outside a run or placed by a
-- restore. `quiet` keeps a row for the full log and out of counts.
--
-- Nothing from before this is invented: each route stands as one baseline
-- row, dated to this upgrade, with its members, count and reference then.
CREATE TABLE route_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    route_id TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    kind TEXT NOT NULL,
    details TEXT,
    run_key TEXT,
    quiet INTEGER NOT NULL DEFAULT 0,
    actor TEXT,
    batch TEXT
);

CREATE INDEX idx_route_history_route ON route_history (route_id, at);
CREATE INDEX idx_route_history_run_key ON route_history (run_key);

-- The activity ids each row names, one row per id, so the changes naming one
-- activity are found through an index. The triggers keep it level with the
-- history whatever writes to it.
CREATE TABLE route_history_activity (
    activity_id TEXT NOT NULL,
    history_id INTEGER NOT NULL REFERENCES route_history(id) ON DELETE CASCADE,
    PRIMARY KEY (activity_id, history_id)
) WITHOUT ROWID;

CREATE INDEX idx_route_history_activity_row ON route_history_activity (history_id);

CREATE TRIGGER route_history_activity_ai AFTER INSERT ON route_history
WHEN NEW.details IS NOT NULL AND json_valid(NEW.details) AND json_type(NEW.details) = 'object'
BEGIN
    INSERT OR IGNORE INTO route_history_activity (activity_id, history_id)
    SELECT v.value, NEW.id FROM json_each(NEW.details, '$.activities_in') v WHERE v.type = 'text'
    UNION SELECT v.value, NEW.id FROM json_each(NEW.details, '$.activities_out') v
    WHERE v.type = 'text'
    UNION SELECT json_extract(NEW.details, '$.reference.before'), NEW.id
    WHERE json_type(NEW.details, '$.reference.before') = 'text'
    UNION SELECT json_extract(NEW.details, '$.reference.after'), NEW.id
    WHERE json_type(NEW.details, '$.reference.after') = 'text';
END;

CREATE TRIGGER route_history_activity_au AFTER UPDATE OF details ON route_history
BEGIN
    DELETE FROM route_history_activity WHERE history_id = OLD.id;
    INSERT OR IGNORE INTO route_history_activity (activity_id, history_id)
    SELECT v.value, NEW.id FROM json_each(NEW.details, '$.activities_in') v
    WHERE NEW.details IS NOT NULL AND json_valid(NEW.details) AND v.type = 'text'
    UNION SELECT v.value, NEW.id FROM json_each(NEW.details, '$.activities_out') v
    WHERE NEW.details IS NOT NULL AND json_valid(NEW.details) AND v.type = 'text'
    UNION SELECT json_extract(NEW.details, '$.reference.before'), NEW.id
    WHERE NEW.details IS NOT NULL AND json_valid(NEW.details)
      AND json_type(NEW.details, '$.reference.before') = 'text'
    UNION SELECT json_extract(NEW.details, '$.reference.after'), NEW.id
    WHERE NEW.details IS NOT NULL AND json_valid(NEW.details)
      AND json_type(NEW.details, '$.reference.after') = 'text';
END;

CREATE TRIGGER route_history_activity_ad AFTER DELETE ON route_history
BEGIN
    DELETE FROM route_history_activity WHERE history_id = OLD.id;
END;

-- One baseline per route of two activities or more, as it stands now.
INSERT INTO route_history (route_id, kind, details, actor)
SELECT g.id, 'baseline',
       json_object(
           'activities_in', json(g.activity_ids),
           'count', json_object('after', json_array_length(g.activity_ids)),
           'reference', json_object('after', g.representative_id),
           'length', json_object('after',
               (SELECT m.distance FROM activity_metrics m
                WHERE m.activity_id = g.representative_id)),
           'name', json_object('after',
               (SELECT n.custom_name FROM route_names n WHERE n.route_id = g.id))
       ),
       'upgrade'
FROM route_groups g
WHERE json_valid(g.activity_ids) AND json_type(g.activity_ids) = 'array'
  AND json_array_length(g.activity_ids) >= 2
ORDER BY g.id;

-- A write marks the route it names in the change feed, as the declaration
-- says.
CREATE TRIGGER IF NOT EXISTS link_feed_route_history_ai AFTER INSERT ON route_history
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_history_au AFTER UPDATE ON route_history
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(NEW.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL AND OLD.route_id IS NOT NEW.route_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_route_history_ad AFTER DELETE ON route_history
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'routes', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'routes', CAST(OLD.route_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.route_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
