-- The activity ids each ledger row names, one row per id, so the changes
-- naming one activity are found through an index and not by scanning every
-- row's details.
--
-- Every string held at the top level of a row's details, and every string in
-- a top-level array, is listed. That is wider than the keys a reader checks,
-- which still decide what counts; the table only narrows which rows are
-- parsed. The triggers keep it level with the ledger whatever writes to it.

CREATE TABLE section_history_activity (
    activity_id TEXT NOT NULL,
    history_id INTEGER NOT NULL REFERENCES section_history(id) ON DELETE CASCADE,
    PRIMARY KEY (activity_id, history_id)
) WITHOUT ROWID;

CREATE INDEX idx_section_history_activity_row ON section_history_activity(history_id);

INSERT OR IGNORE INTO section_history_activity (activity_id, history_id)
SELECT DISTINCT v.value, h.id
FROM section_history h, json_each(h.details) k, json_each(k.value) v
WHERE h.details IS NOT NULL AND json_valid(h.details)
  AND k.type = 'array' AND v.type = 'text';

INSERT OR IGNORE INTO section_history_activity (activity_id, history_id)
SELECT DISTINCT k.value, h.id
FROM section_history h, json_each(h.details) k
WHERE h.details IS NOT NULL AND json_valid(h.details)
  AND json_type(h.details) = 'object' AND k.type = 'text';

CREATE TRIGGER section_history_activity_ai AFTER INSERT ON section_history
WHEN NEW.details IS NOT NULL AND json_valid(NEW.details) AND json_type(NEW.details) = 'object'
BEGIN
    INSERT OR IGNORE INTO section_history_activity (activity_id, history_id)
    SELECT k.value, NEW.id FROM json_each(NEW.details) k WHERE k.type = 'text';
    INSERT OR IGNORE INTO section_history_activity (activity_id, history_id)
    SELECT v.value, NEW.id FROM json_each(NEW.details) k, json_each(k.value) v
    WHERE k.type = 'array' AND v.type = 'text';
END;

CREATE TRIGGER section_history_activity_au AFTER UPDATE OF details ON section_history
BEGIN
    DELETE FROM section_history_activity WHERE history_id = OLD.id;
    INSERT OR IGNORE INTO section_history_activity (activity_id, history_id)
    SELECT k.value, NEW.id FROM json_each(NEW.details) k
    WHERE NEW.details IS NOT NULL AND json_valid(NEW.details)
      AND json_type(NEW.details) = 'object' AND k.type = 'text';
    INSERT OR IGNORE INTO section_history_activity (activity_id, history_id)
    SELECT v.value, NEW.id FROM json_each(NEW.details) k, json_each(k.value) v
    WHERE NEW.details IS NOT NULL AND json_valid(NEW.details)
      AND json_type(NEW.details) = 'object' AND k.type = 'array' AND v.type = 'text';
END;

CREATE TRIGGER section_history_activity_ad AFTER DELETE ON section_history
BEGIN
    DELETE FROM section_history_activity WHERE history_id = OLD.id;
END;
