-- What changed on an activity: a figure a sync rewrote, a removal, a copy
-- that joined or left, an edit, a best effort passed. One row per change,
-- written in the transaction that made it, so a change rolled back leaves no
-- row.
--
-- The rows are a record of the library and outlive the activity they name,
-- so nothing keys them to `activities` and a removal leaves them. A reader
-- folds repeats, since raw rows are kept as written. `at` is when this
-- library noticed the change, not when the source made it. `run_key` names
-- the run that wrote the row, and is null for a row written outside a run or
-- placed by a restore.
--
-- The table starts empty: nothing from before it is written back.
CREATE TABLE activity_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    activity_id TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    run_key TEXT,
    event TEXT NOT NULL,
    field TEXT,
    before_value TEXT,
    after_value TEXT,
    other_activity_id TEXT,
    source TEXT,
    actor TEXT,
    batch TEXT,
    quiet INTEGER NOT NULL DEFAULT 0,
    details TEXT
);

CREATE INDEX idx_activity_history_activity ON activity_history (activity_id, at);
CREATE INDEX idx_activity_history_other ON activity_history (other_activity_id);
CREATE INDEX idx_activity_history_at ON activity_history (at);
CREATE INDEX idx_activity_history_run_key ON activity_history (run_key);

-- A write marks the activity it names in the change feed, as the
-- declaration says.
CREATE TRIGGER IF NOT EXISTS link_feed_activity_history_ai AFTER INSERT ON activity_history
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_activity_history_au AFTER UPDATE ON activity_history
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

CREATE TRIGGER IF NOT EXISTS link_feed_activity_history_ad AFTER DELETE ON activity_history
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
