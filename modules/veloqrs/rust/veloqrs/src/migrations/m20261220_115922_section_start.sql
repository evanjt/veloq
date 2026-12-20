-- Where each section's line begins, so the Nearby order and the distance
-- filter read it from the row rather than resolving every section's line.
--
-- Left empty here: the open fills each empty start from the section's line,
-- and a write that moves the line empties its start again, so an empty start
-- is read from the line until then.
ALTER TABLE sections ADD COLUMN start_lat REAL;
ALTER TABLE sections ADD COLUMN start_lng REAL;

CREATE INDEX IF NOT EXISTS idx_sections_start_owed ON sections(id) WHERE start_lat IS NULL;
