-- The watch settings each watch last named as held, one row per watch and
-- setting. The athlete's own choice lives in `settings`, which a backup
-- carries; this is what a watch confirmed, so a setting reads as waiting until
-- the watch's answer names the value the athlete chose. The rows describe this
-- handset's watches, so a sign-out takes them and a backup never carries them.
-- Empty on every library from before the table.
CREATE TABLE watch_settings (
    watch_id TEXT NOT NULL,
    key TEXT NOT NULL,
    held_value INTEGER NOT NULL,
    held_at INTEGER NOT NULL,
    PRIMARY KEY (watch_id, key)
) WITHOUT ROWID;
