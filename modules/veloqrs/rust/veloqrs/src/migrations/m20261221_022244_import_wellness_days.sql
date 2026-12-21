-- An import counts the days of wellness its export files hold.
--
-- `wellness_days` is the number of days a scan found in the collection's
-- export files, and once the run stores them, the number it stored. Runs
-- written before this migration read zero.

ALTER TABLE import_runs ADD COLUMN wellness_days INTEGER NOT NULL DEFAULT 0;
