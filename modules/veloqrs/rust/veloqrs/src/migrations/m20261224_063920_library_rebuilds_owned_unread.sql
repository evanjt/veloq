-- How many rows a rebuild could not read in the old file in the tables that
-- hold the athlete's own records beyond the ones counted before: what they set
-- on an activity, their lifts, kept original files and every other record.
ALTER TABLE library_rebuilds ADD COLUMN details_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN lifts_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN files_unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_rebuilds ADD COLUMN others_unread INTEGER NOT NULL DEFAULT 0;
