-- The Best Efforts judgement owed mark is this library's own bookkeeping, and
-- no linked read shows it. Writing or clearing it must not mark the settings
-- domain, or every stored activity would ask a linked browser to read the
-- settings again.

DROP TRIGGER IF EXISTS link_feed_settings_ai;
DROP TRIGGER IF EXISTS link_feed_settings_au;
DROP TRIGGER IF EXISTS link_feed_settings_ad;

CREATE TRIGGER IF NOT EXISTS link_feed_settings_ai AFTER INSERT ON settings
WHEN NEW.key <> '__best_efforts_judgement_owed'
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_settings_au AFTER UPDATE ON settings
WHEN NEW.key <> '__best_efforts_judgement_owed' OR OLD.key <> '__best_efforts_judgement_owed'
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_settings_ad AFTER DELETE ON settings
WHEN OLD.key <> '__best_efforts_judgement_owed'
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'settings', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
