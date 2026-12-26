-- Which activity answered which plan entry, as the athlete said it: one row
-- per activity, the athlete's word over the source's pairing.
--
-- `owner` is whose entry it is, `athlete` for a line of the week plan and
-- `source` for a received event, and `entry` its id. Both empty says the
-- activity is in no plan, so a sync that stores the source's pairing again
-- does not bring a refused one back. `origin` says how the pair was made: a
-- recording started from the entry, or the athlete's hand. `absent_as` holds
-- the recording's identity while its activity is gone from the source,
-- `asked_at` the athlete's own act not yet read back, and `agreed_event` what
-- intervals.icu last said for the activity. A pair whose entry is not held
-- stays, and is drawn once the entry is.
--
-- The activity a line was recorded from moves in, then its column goes. A key
-- parked for a health session moves as it stands. Where two lines name one
-- activity, the line changed last keeps it.
--
-- A write marks the calendar and the activity in the change feed, through the
-- triggers `link_feed::table_trigger_sql` writes for the table.

CREATE TABLE IF NOT EXISTS plan_pairs (
    activity_id TEXT PRIMARY KEY,
    owner TEXT,
    entry TEXT,
    origin TEXT NOT NULL,
    decided_at INTEGER NOT NULL,
    absent_as TEXT,
    asked_at INTEGER,
    agreed_event TEXT
);

CREATE INDEX IF NOT EXISTS idx_plan_pairs_entry ON plan_pairs(owner, entry);

INSERT INTO plan_pairs (activity_id, owner, entry, origin, decided_at)
SELECT recorded_activity_id, 'athlete', id, 'recording', updated_at
FROM week_plan_lines
WHERE recorded_activity_id IS NOT NULL AND TRIM(recorded_activity_id) != ''
ORDER BY updated_at, id
ON CONFLICT (activity_id) DO UPDATE SET
    entry = excluded.entry,
    decided_at = excluded.decided_at;

ALTER TABLE week_plan_lines DROP COLUMN recorded_activity_id;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_pairs_ai AFTER INSERT ON plan_pairs
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(NEW.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_pairs_au AFTER UPDATE ON plan_pairs
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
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

CREATE TRIGGER IF NOT EXISTS link_feed_plan_pairs_ad AFTER DELETE ON plan_pairs
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'activities', CAST(OLD.activity_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.activity_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
