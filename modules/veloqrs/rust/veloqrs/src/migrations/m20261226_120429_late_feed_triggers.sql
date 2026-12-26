-- Four feeding tables were made after the change feed was gated, by scripts
-- that gave them the ungated trigger body or none, so their feed wrote marks
-- with no browser linked until an open remade the triggers. Each is made again
-- here with the body `link_feed::table_trigger_sql` writes.

DROP TRIGGER IF EXISTS link_feed_plan_stand_ins_ai;
DROP TRIGGER IF EXISTS link_feed_plan_stand_ins_au;
DROP TRIGGER IF EXISTS link_feed_plan_stand_ins_ad;
DROP TRIGGER IF EXISTS link_feed_plan_links_ai;
DROP TRIGGER IF EXISTS link_feed_plan_links_au;
DROP TRIGGER IF EXISTS link_feed_plan_links_ad;
DROP TRIGGER IF EXISTS link_feed_section_ends_ai;
DROP TRIGGER IF EXISTS link_feed_section_ends_au;
DROP TRIGGER IF EXISTS link_feed_section_ends_ad;
DROP TRIGGER IF EXISTS link_feed_section_waiting_ai;
DROP TRIGGER IF EXISTS link_feed_section_waiting_au;
DROP TRIGGER IF EXISTS link_feed_section_waiting_ad;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_stand_ins_ai AFTER INSERT ON plan_stand_ins
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_stand_ins_au AFTER UPDATE ON plan_stand_ins
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_stand_ins_ad AFTER DELETE ON plan_stand_ins
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_links_ai AFTER INSERT ON plan_links
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_links_au AFTER UPDATE ON plan_links
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_links_ad AFTER DELETE ON plan_links
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_ends_ai AFTER INSERT ON section_ends
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_ends_au AFTER UPDATE ON section_ends
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_ends_ad AFTER DELETE ON section_ends
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_waiting_ai AFTER INSERT ON section_waiting
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_waiting_au AFTER UPDATE ON section_waiting
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(NEW.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE NEW.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL AND OLD.section_id IS NOT NEW.section_id
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_section_waiting_ad AFTER DELETE ON section_waiting
WHEN (SELECT linked FROM link_clock)
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'sections', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
    INSERT INTO link_marks (domain, item, revision, gone, gone_at)
    SELECT 'sections', CAST(OLD.section_id AS TEXT), revision + 1, 0, NULL
    FROM link_clock WHERE OLD.section_id IS NOT NULL
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision
    WHERE link_marks.revision IS NOT excluded.revision;
END;
