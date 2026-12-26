-- What the athlete changed or hid, in Veloq only, of an event a source sent.
--
-- One row per event, keyed by the source's event id. Only the fields the
-- athlete changed are held, and `fields` lists them, so a field listed with no
-- value is one they cleared. Everything else is read from the held event, so a
-- coach's description never enters this table. A change of words is a splice
-- in `words_edit`: where it starts in bytes, how many bytes go, the bytes put
-- in, and a hash of the text it was made on. `workout_id` names the entry's own
-- row of `plan_workouts` when its steps are replaced here. `base` holds the
-- event as it stood when first changed, less its words: its kind, days, sport,
-- name and figures, so it can be drawn before the event itself arrives and so
-- a change made there since can be told. `base_day` and `base_last_day` are
-- its days again, for the read of a window. A health mark never has a row.
--
-- The athlete wrote them, so the table is a record and travels with a backup.
-- A write marks the calendar in the change feed.

CREATE TABLE IF NOT EXISTS plan_stand_ins (
    event_id TEXT PRIMARY KEY,
    account_ref TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    fields TEXT NOT NULL,
    day TEXT,
    end_day TEXT,
    starts_at TEXT,
    name TEXT,
    sport TEXT,
    priority TEXT,
    planned_seconds INTEGER,
    planned_metres REAL,
    words_edit TEXT,
    workout_id TEXT,
    base TEXT NOT NULL,
    base_day TEXT NOT NULL,
    base_last_day TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plan_stand_ins_day
    ON plan_stand_ins(day) WHERE day IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_plan_stand_ins_base_day
    ON plan_stand_ins(base_day) WHERE day IS NULL;

CREATE INDEX IF NOT EXISTS idx_plan_stand_ins_long
    ON plan_stand_ins(COALESCE(end_day, base_last_day))
    WHERE COALESCE(end_day, base_last_day) > COALESCE(day, base_day);

CREATE TRIGGER IF NOT EXISTS link_feed_plan_stand_ins_ai AFTER INSERT ON plan_stand_ins
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_stand_ins_au AFTER UPDATE ON plan_stand_ins
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_stand_ins_ad AFTER DELETE ON plan_stand_ins
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
