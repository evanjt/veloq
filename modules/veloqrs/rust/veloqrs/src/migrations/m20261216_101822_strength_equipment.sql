-- The equipment the athlete loads strength weights from: bars, plates and
-- fixed-weight pieces.
--
-- The three tables are one setup, read and replaced whole. A library with no
-- row in any of them has no setup, which is how every library starts. Weights
-- are in kilograms whatever unit the athlete enters them in. `count` is single
-- pieces: plates across every side, and a pair of dumbbells as 2. `kind` is
-- `dumbbell_handle`, `barbell` or `ez_bar` for a bar, and `dumbbell` or
-- `kettlebell` for a fixed piece. `position` is the order the athlete listed
-- the bars in, and two bars may be alike. The athlete made the rows and no
-- sync refills them, so the tables are a record and travel with a backup. A
-- write marks strength in the change feed, through the triggers
-- `link_feed::table_trigger_sql` writes for each table.

CREATE TABLE IF NOT EXISTS strength_equipment_bars (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    weight_kg REAL NOT NULL,
    count INTEGER NOT NULL,
    position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS strength_equipment_plates (
    weight_kg REAL PRIMARY KEY NOT NULL,
    count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS strength_equipment_fixed (
    kind TEXT NOT NULL,
    weight_kg REAL NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (kind, weight_kg)
);

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_bars_ai AFTER INSERT ON strength_equipment_bars
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_bars_au AFTER UPDATE ON strength_equipment_bars
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_bars_ad AFTER DELETE ON strength_equipment_bars
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_plates_ai AFTER INSERT ON strength_equipment_plates
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_plates_au AFTER UPDATE ON strength_equipment_plates
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_plates_ad AFTER DELETE ON strength_equipment_plates
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_fixed_ai AFTER INSERT ON strength_equipment_fixed
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_fixed_au AFTER UPDATE ON strength_equipment_fixed
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_strength_equipment_fixed_ad AFTER DELETE ON strength_equipment_fixed
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'strength', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
