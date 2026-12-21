-- A scanned entry keeps the name the collection's index gives its ride, so
-- the preview lists an exported ride by its name rather than its file. Entries
-- written before this migration, and entries no index lists, leave it empty.

ALTER TABLE import_entries ADD COLUMN listed_name TEXT;
