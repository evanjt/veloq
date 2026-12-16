-- A ride with no route has no `activities` row, so the foreign key on
-- `activity_curves` refused its figures. SQLite cannot drop a constraint, so
-- the table is rebuilt with every row kept and its link-feed triggers, which go
-- with the old table, are made again. Removal clears the rows itself.
CREATE TABLE activity_curves_unkeyed (
    activity_id TEXT NOT NULL,
    -- 'power', 'pace' or 'hr'
    kind TEXT NOT NULL,
    -- The best figures at the standard durations or distances, packed.
    points BLOB NOT NULL,
    PRIMARY KEY (activity_id, kind)
);

INSERT INTO activity_curves_unkeyed (activity_id, kind, points)
SELECT activity_id, kind, points FROM activity_curves;

DROP TABLE activity_curves;

ALTER TABLE activity_curves_unkeyed RENAME TO activity_curves;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_curves_ai AFTER INSERT ON activity_curves
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_curves_au AFTER UPDATE ON activity_curves
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL AND OLD.activity_id IS NOT NEW.activity_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_curves_ad AFTER DELETE ON activity_curves
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'series', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'series', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
