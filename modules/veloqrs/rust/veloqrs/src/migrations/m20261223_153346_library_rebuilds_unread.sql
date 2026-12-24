-- How many rows of each owned kind a rebuild could not read in the old file,
-- beside the counts it kept. A rebuild that lost nothing has all zeros.
ALTER TABLE library_rebuilds ADD COLUMN history_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN geometry_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN pins_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN sections_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN intents_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN recordings_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN route_names_unread INTEGER NOT NULL DEFAULT 0;
