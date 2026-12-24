-- Every run has a durable key: 16 hex characters minted when it starts. The
-- history row of the run carries it, and so does every ledger row and line
-- version the run wrote, in the transaction that wrote them, so a change
-- names its run and a run names its changes.
--
-- A bare row id cannot do this. The history has no AUTOINCREMENT, so a
-- trimmed id is given again, and a salvage carries the ledger and leaves the
-- history behind. A line version's row id moves under a VACUUM.
--
-- Rows written before this carry no key and read as an unknown run. Nothing
-- matches them to a run by time.

ALTER TABLE job_run_log ADD COLUMN run_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_job_run_log_run_key ON job_run_log (run_key);

ALTER TABLE section_history ADD COLUMN run_key TEXT;
CREATE INDEX IF NOT EXISTS idx_section_history_run_key ON section_history (run_key);

ALTER TABLE section_geometry ADD COLUMN run_key TEXT;
CREATE INDEX IF NOT EXISTS idx_section_geometry_run_key ON section_geometry (run_key);

-- A transaction that writes a run's changes holds the run's key in
-- `schema_info` under `run_key_held` from its first ledger write until just
-- before it commits. Every ledger row and line version inserted meanwhile is
-- given that key, whichever writer inserted it, and a row inserted in any
-- other transaction is given none. A row inserted with a key of its own, as a
-- salvage copies one, keeps it.
CREATE TRIGGER IF NOT EXISTS section_history_run_key AFTER INSERT ON section_history
WHEN NEW.run_key IS NULL AND EXISTS (SELECT 1 FROM schema_info WHERE key = 'run_key_held')
BEGIN
    UPDATE section_history
    SET run_key = (SELECT value FROM schema_info WHERE key = 'run_key_held')
    WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS section_geometry_run_key AFTER INSERT ON section_geometry
WHEN NEW.run_key IS NULL AND EXISTS (SELECT 1 FROM schema_info WHERE key = 'run_key_held')
BEGIN
    UPDATE section_geometry
    SET run_key = (SELECT value FROM schema_info WHERE key = 'run_key_held')
    WHERE rowid = NEW.rowid;
END;
