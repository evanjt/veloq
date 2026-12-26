-- How many rows a rebuild could not read in the tables no sync fills again
-- (wellness days from a file or a health platform, a removed account's planned
-- workouts), counted when the catalogue copy ends.
ALTER TABLE library_rebuilds ADD COLUMN unrefillable_unread INTEGER NOT NULL DEFAULT 0;
