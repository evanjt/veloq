-- Where a ride is owed and where it has gone: one row per ride, target and
-- account. `target` takes the kind words `ride_sources` uses, `'intervals'`
-- for every row this writes. A ride keeps its row after the target confirms
-- it, stamped with `confirmed_at`, so the record of where it was sent
-- outlives the recording.
--
-- The row is keyed by the ride, not by the recording: the key the recording
-- was written under, or the key a recording's ride takes before an upload
-- names it when it has none. `account_ref` is the account the upload goes
-- to, the recording's athlete or the empty string for an unstamped one.
-- `linked` says the ride's row has taken the reference the target gave it.
--
-- The upload columns on `recordings` stay in place, unread from here on. A
-- write marks the activities in the change feed, as a write to `recordings`
-- did, through the triggers `link_feed::table_trigger_sql` writes for the
-- table.

CREATE TABLE ride_uploads (
    activity_id TEXT NOT NULL,
    target TEXT NOT NULL,
    account_ref TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL,
    upstream_ref TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_attempt_at INTEGER,
    last_error TEXT,
    in_doubt INTEGER NOT NULL DEFAULT 0,
    linked INTEGER NOT NULL DEFAULT 0,
    effort_sent INTEGER NOT NULL DEFAULT 0,
    confirmed_at INTEGER,
    PRIMARY KEY (activity_id, target, account_ref)
);

CREATE INDEX IF NOT EXISTS idx_ride_uploads_state ON ride_uploads(target, state);

-- Two recordings of one ride hold one row, the earlier recording's.
INSERT OR IGNORE INTO ride_uploads (activity_id, target, account_ref, state, upstream_ref,
                                    attempts, last_attempt_at, last_error, in_doubt, linked,
                                    effort_sent)
SELECT COALESCE(engine_activity_id, 'local-recording-' || id),
       'intervals',
       COALESCE(athlete_id, ''),
       upload_status,
       intervals_activity_id,
       retry_count,
       CAST(last_attempt_at AS INTEGER),
       last_error,
       upload_in_doubt,
       engine_reconciled,
       rpe_sent
FROM recordings
ORDER BY created_at, id;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_uploads_ai AFTER INSERT ON ride_uploads
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_uploads_au AFTER UPDATE ON ride_uploads
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_ride_uploads_ad AFTER DELETE ON ride_uploads
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'activities', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
