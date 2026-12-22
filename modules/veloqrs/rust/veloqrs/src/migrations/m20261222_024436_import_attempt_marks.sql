-- An import run keeps the entry a walk was about to read and how often.
--
-- `walk_starts` counts the walks begun since the run last advanced,
-- `attempt_entry` is the entry read in careful mode, and `attempts` how often
-- that entry was begun and not finished. A run written before this migration
-- reads none of them.

ALTER TABLE import_runs ADD COLUMN walk_starts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_runs ADD COLUMN attempt_entry INTEGER;
ALTER TABLE import_runs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
