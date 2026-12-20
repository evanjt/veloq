-- What each background Garmin check did, so a phone in hand can say why no
-- Garmin alert came.
--
-- The check runs in a process with no JavaScript, and a device build logs at
-- warn, so neither the lane's in-memory counters nor a log line outlives it.
-- One row is written when a check ends, however it ends, and holds no key,
-- token or ride content. The writer trims to the newest rows on each insert.
CREATE TABLE garmin_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    -- When the check started, in epoch milliseconds.
    started_at INTEGER NOT NULL,
    took_ms INTEGER NOT NULL,

    -- What started it: background or app.
    trigger TEXT NOT NULL,

    -- checked, held, no-key, notifications-off, offline, refused, failed or
    -- out-of-time.
    outcome TEXT NOT NULL,

    requests INTEGER NOT NULL DEFAULT 0,

    -- reused or exchanged; null when no request was sent.
    token TEXT,

    -- A refusal: the status, the request that met it (token, list or
    -- download) and the Retry-After in seconds when Garmin sent one.
    refusal_status INTEGER,
    refusal_request TEXT,
    retry_after_secs INTEGER,

    -- When the lane lifts, in epoch milliseconds, for a refusal or a hold.
    hold_until INTEGER,

    rides_listed INTEGER NOT NULL DEFAULT 0,
    rides_new INTEGER NOT NULL DEFAULT 0,
    rides_posted INTEGER NOT NULL DEFAULT 0,

    -- Seconds from a posted ride's end, as Garmin lists it, to the post: the
    -- smallest and the largest of the run.
    fastest_post_secs INTEGER,
    slowest_post_secs INTEGER
);

CREATE INDEX idx_garmin_checks_started ON garmin_checks(started_at DESC, id DESC);
