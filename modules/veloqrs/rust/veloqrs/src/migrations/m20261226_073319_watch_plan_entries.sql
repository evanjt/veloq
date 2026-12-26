-- What each watch holds of the coming week's plan, one row per watch and
-- entry. `entry_handle` is the short name an entry goes by on the watch,
-- `made_revision` the revision last composed for that watch and
-- `held_revision` the one the watch last named as held, with `held_at` the
-- second it did. A revision is a digest of the composed entry, so an edit or a
-- change of threshold owes that entry alone. The rows describe this library's
-- plan on this handset's watches, so a sign-out takes them and a backup never
-- carries them. Empty on every library from before the table.
CREATE TABLE watch_plan_entries (
    watch_id TEXT NOT NULL,
    entry_handle TEXT NOT NULL,
    made_revision INTEGER,
    held_revision INTEGER,
    held_at INTEGER,
    PRIMARY KEY (watch_id, entry_handle)
) WITHOUT ROWID;
