-- The rides whose kept original has been read for the temperature it carries,
-- so a file with none is decoded once and not at every open.
CREATE TABLE temperature_checked (
    activity_id TEXT PRIMARY KEY NOT NULL
);
