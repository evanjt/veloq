-- Typed columns for every fact a list of received calendar events needs, so a
-- week, a count or a marker is read from columns and indexes instead of
-- parsing each body.
--
-- The columns start empty. The engine's one reader fills them from `raw`, on
-- the upgrade that runs this script and on every store after it, and stamps
-- `reader_version`, so a row filled by an older reader is filled again.
-- A body the reader cannot parse keeps empty columns and is kept.

-- The account that sent the event, and when another account took its place.
-- A null account with no departure is the library's present account.
ALTER TABLE calendar_event_bodies ADD COLUMN account_ref TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN departed_at INTEGER;
-- Not in a list that covered its day, answered by id but not listed, and
-- answered gone by id: epoch seconds of the pass that saw it.
ALTER TABLE calendar_event_bodies ADD COLUMN absent_since INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN hidden_there INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN gone_at INTEGER;
-- The version of the reader that filled the typed columns. 0: never filled.
ALTER TABLE calendar_event_bodies ADD COLUMN reader_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE calendar_event_bodies ADD COLUMN remote_updated TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN calendar_id INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN external_id TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN category TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN sport TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN name TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN plan_name TEXT;
-- Local days as YYYY-MM-DD, the last one inclusive, and a local HH:MM start.
ALTER TABLE calendar_event_bodies ADD COLUMN first_day TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN last_day TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN starts_at TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN for_week INTEGER;
-- Hidden from the athlete by the coach or the athlete there.
ALTER TABLE calendar_event_bodies ADD COLUMN hidden INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN planned_seconds INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN planned_metres REAL;
ALTER TABLE calendar_event_bodies ADD COLUMN load REAL;
ALTER TABLE calendar_event_bodies ADD COLUMN target_seconds INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN target_metres REAL;
ALTER TABLE calendar_event_bodies ADD COLUMN target_load REAL;
ALTER TABLE calendar_event_bodies ADD COLUMN availability TEXT;
ALTER TABLE calendar_event_bodies ADD COLUMN max_training_seconds INTEGER;
ALTER TABLE calendar_event_bodies ADD COLUMN paired_ref TEXT;

-- A week and the weeks list: the day range, the offered marks, then what a
-- row is counted by, so neither reads the table.
CREATE INDEX IF NOT EXISTS idx_calendar_event_bodies_week ON calendar_event_bodies(
    first_day, last_day, account_ref, departed_at, absent_since, hidden_there, gone_at,
    hidden, category, sport, planned_seconds, planned_metres, load, paired_ref
);

-- A long holiday, found without reading every event before it.
CREATE INDEX IF NOT EXISTS idx_calendar_event_bodies_span
    ON calendar_event_bodies(last_day) WHERE last_day > first_day;

-- The next race and the markers on the weeks list.
CREATE INDEX IF NOT EXISTS idx_calendar_event_bodies_markers
    ON calendar_event_bodies(first_day)
    WHERE category IN ('RACE_A', 'RACE_B', 'RACE_C', 'PLAN', 'SEASON_START');

-- The fold of the events this app wrote there.
CREATE INDEX IF NOT EXISTS idx_calendar_event_bodies_external
    ON calendar_event_bodies(external_id) WHERE external_id IS NOT NULL;

-- The event one activity answered.
CREATE INDEX IF NOT EXISTS idx_calendar_event_bodies_paired
    ON calendar_event_bodies(paired_ref) WHERE paired_ref IS NOT NULL;
