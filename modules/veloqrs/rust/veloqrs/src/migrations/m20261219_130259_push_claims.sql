-- What each post-activity entry claimed, and the numbers it was judged on.
--
-- push_runs keeps how a run ended and the title and body it put in the tray.
-- That cannot answer a complaint about a claim: which section or route the
-- name meant, which activity was the rival, the two times, the sport compared,
-- and whether the ride's route had settled when the ladder read. A claim
-- record keeps those, written in the transaction of the run it belongs to.
--
-- The id is insertion order, which the trim and every reader use rather than
-- the wall clock, since a phone's clock can step backwards between two runs.
-- The writer trims to the newest rows and a bounded age on each insert.
CREATE TABLE IF NOT EXISTS push_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Seconds since the epoch.
    ts INTEGER NOT NULL,

    -- The library row the ride lives on.
    activity_id TEXT NOT NULL,

    -- The id intervals.icu named it by, when the run had one.
    upstream_id TEXT,

    -- The webhook event, when the platform passed it on.
    event_type TEXT,

    -- webhook, ios-extension, garmin-pull or health-read.
    path TEXT NOT NULL,

    -- How the run was recorded in push_runs, and what it did with the entry:
    -- post, withhold or replace.
    outcome TEXT NOT NULL,
    placement TEXT NOT NULL,

    -- The ladder's rung, none for a plain entry.
    rung TEXT NOT NULL,

    -- The sport the comparison was made within.
    sport_type TEXT,

    title TEXT NOT NULL,
    body TEXT NOT NULL,

    -- The finding whole, with no name given up to the cap.
    sentence TEXT,

    -- The locale of the templates the sentence was built from.
    locale TEXT,

    -- Whether the route membership had settled when the ladder read. Null for
    -- a run that waited on no regroup.
    settled INTEGER,

    -- The figures behind the claim as JSON, carrying their own version.
    facts TEXT NOT NULL DEFAULT '{}',

    -- When the entry reached the tray, in seconds since the epoch. Null for an
    -- entry withheld, or put forward and not yet presented.
    delivered_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_push_claims_activity ON push_claims (activity_id, id);
