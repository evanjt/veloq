-- An import keeps the days of wellness its export files held beside those it
-- stored, so a run whose day write was refused can say so.
--
-- `wellness_found` is the number of days the collection's export files held
-- when the run last read them, and `wellness_unread` is 1 when that read
-- stopped before the end of the files. `wellness_days` is the number stored.
-- A run written before this migration found the days it holds.

ALTER TABLE import_runs ADD COLUMN wellness_found INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_runs ADD COLUMN wellness_unread INTEGER NOT NULL DEFAULT 0;
UPDATE import_runs SET wellness_found = wellness_days;
