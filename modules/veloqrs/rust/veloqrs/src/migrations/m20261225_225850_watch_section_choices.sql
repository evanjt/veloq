-- What the athlete chose for a section on the watch: always held, or never sent. A section with
-- no row is left to the ranking. The rows are the athlete's own work keyed by section id, so a
-- record backup carries them and a sign-out takes them.
CREATE TABLE watch_section_choices (
    section_id TEXT NOT NULL PRIMARY KEY,
    choice TEXT NOT NULL
) WITHOUT ROWID;
