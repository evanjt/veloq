-- What each watch holds of the sections Veloq sends it, one row per watch and
-- section. `made_revision` is the revision last composed for that watch and
-- `held_revision` the one the watch last named as held, with `held_at` the
-- second it did. A revision is a digest of the composed section, so a new
-- best, a rename or a recut line changes it and that section alone is owed.
-- The rows describe this library's sections on this handset's watches, so a
-- sign-out takes them and a backup never carries them. Empty on every library
-- from before the table.
CREATE TABLE watch_sections (
    watch_id TEXT NOT NULL,
    section_id TEXT NOT NULL,
    made_revision INTEGER,
    held_revision INTEGER,
    held_at INTEGER,
    PRIMARY KEY (watch_id, section_id)
) WITHOUT ROWID;
