-- The labels the athlete put on an activity.
--
-- `label` is the text as the library first held it and `label_key` its folded
-- form, so "Gravel" and "gravel" are one label. Every row of one key carries
-- the same spelling. A row outlives its activity's removal, as the edits do, so
-- a sync that stores the activity again finds its labels: there is no foreign
-- key to `activities`.
--
-- Empty on every library from before the table: no release kept a label.
CREATE TABLE activity_labels (
    activity_id TEXT NOT NULL,
    label TEXT NOT NULL,
    label_key TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (activity_id, label_key)
);

CREATE INDEX idx_activity_labels_key ON activity_labels (label_key);

CREATE TRIGGER IF NOT EXISTS link_feed_activity_labels_ai AFTER INSERT ON activity_labels
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_labels_au AFTER UPDATE ON activity_labels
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

CREATE TRIGGER IF NOT EXISTS link_feed_activity_labels_ad AFTER DELETE ON activity_labels
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

