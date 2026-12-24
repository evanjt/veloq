-- An entry whose bytes an earlier entry of the same run held is a copy within
-- the collection. It carries the class its first copy was given and names that
-- entry by its number in `copy_of`, so it is counted once, as a copy, and never
-- as a file the library already held. A copy is never stored, so its outcome
-- stays empty, and `import_runs.copies` counts the run's copies. Entries
-- written before this migration leave `copy_of` empty.

ALTER TABLE import_entries ADD COLUMN copy_of INTEGER;

ALTER TABLE import_runs ADD COLUMN copies INTEGER NOT NULL DEFAULT 0;
