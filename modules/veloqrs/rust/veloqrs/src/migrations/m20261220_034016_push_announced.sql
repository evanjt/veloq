-- The entry the platform put in the tray for each activity, kept apart from
-- the push_runs ring.
--
-- push_runs is a log trimmed to the newest runs across every activity, so an
-- activity whose two events land far enough apart has no row left to say it
-- was announced, and the second event alerts again. This table holds one row
-- per activity, written when the platform confirms a post and never trimmed
-- by count. A later event for an activity that has a row here only replaces
-- the tray entry or posts nothing.

CREATE TABLE IF NOT EXISTS push_announced (
    -- The library row the ride lives on.
    activity_id TEXT PRIMARY KEY,

    -- Seconds since the epoch of the first confirmed post.
    first_posted_at INTEGER NOT NULL,

    -- The entry in the tray now, as the platform last confirmed it.
    title TEXT NOT NULL,
    body TEXT NOT NULL,

    -- How the run that produced the entry ended, as push_runs words it:
    -- posted for a highlight, anything else for a plain entry.
    outcome TEXT NOT NULL
);

-- Activities already announced by a build that kept this only in push_runs,
-- so the upgrade does not alert for them a second time.
INSERT OR IGNORE INTO push_announced (activity_id, first_posted_at, title, body, outcome)
SELECT activity_id, ts, posted_title, COALESCE(posted_body, ''), outcome
FROM push_runs
WHERE id IN (SELECT MAX(id) FROM push_runs WHERE posted_title IS NOT NULL AND outcome <> 'owed'
             GROUP BY activity_id);
