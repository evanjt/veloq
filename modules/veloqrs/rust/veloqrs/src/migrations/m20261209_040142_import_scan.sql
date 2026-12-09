-- An import is scanned before anything is stored.
--
-- `import_runs.path` is where the collection was read, so confirming a scanned
-- run walks the same files again.
--
-- Each entry of a scanned run carries its class: new, enhances (a ride the
-- library holds under another row, which the file would add to), held (the
-- same file is already in the library), not_activity, unsupported or
-- unreadable. `activity_id` is the row the scan matched, `start_utc` and
-- `sport` what the file said about its ride, and `adds` what the file would
-- give the row it enhances, as a comma-separated list of original, track and
-- series. `outcome` stays empty until the run is confirmed.

ALTER TABLE import_runs ADD COLUMN path TEXT;

ALTER TABLE import_entries ADD COLUMN class TEXT
    CHECK (class IS NULL OR class IN
        ('new', 'enhances', 'held', 'not_activity', 'unsupported', 'unreadable'));
ALTER TABLE import_entries ADD COLUMN activity_id TEXT;
ALTER TABLE import_entries ADD COLUMN start_utc INTEGER;
ALTER TABLE import_entries ADD COLUMN sport TEXT;
ALTER TABLE import_entries ADD COLUMN adds TEXT;

CREATE INDEX IF NOT EXISTS import_entries_by_class
    ON import_entries (run_id, class, idx);
