-- Where a plan entry stands with a calendar it may be sent to.
--
-- One row per connector, account and entry. `subject` is a line's id, or
-- `event:` and the id of an event a source sent. `remote_id` is the event it
-- stands for there, and `external_id` the key Veloq wrote on it. Two agreed
-- sides are kept, because the server changes what it is sent:
-- `agreed_local` holds each field as Veloq sent it, and `agreed_remote` each
-- field as the server answered it. `theirs` holds the other side's words
-- while the athlete has not answered which stands, and is written in the
-- write that sets `kept_both`. `last_body` holds the whole event while its
-- deletion is owed. `asked_at` is set by the athlete's own command and
-- cleared once the change is read back. A health mark never has a row.
--
-- The athlete's decisions live here, so the table is a record and travels
-- with a backup, less any deletion still owed. A write marks the calendar in
-- the change feed.

CREATE TABLE IF NOT EXISTS plan_links (
    connector TEXT NOT NULL,
    account_ref TEXT NOT NULL,
    subject TEXT NOT NULL,
    remote_id TEXT,
    external_id TEXT,
    made_here INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL,
    agreed_local TEXT,
    agreed_remote TEXT,
    theirs TEXT,
    last_body TEXT,
    asked_at INTEGER,
    reason TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (connector, account_ref, subject)
);

CREATE INDEX IF NOT EXISTS idx_plan_links_remote
    ON plan_links(remote_id);

CREATE INDEX IF NOT EXISTS idx_plan_links_asked
    ON plan_links(asked_at) WHERE asked_at IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_links_ai AFTER INSERT ON plan_links
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_links_au AFTER UPDATE ON plan_links
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS link_feed_plan_links_ad AFTER DELETE ON plan_links
BEGIN
    INSERT INTO link_marks (domain, item, revision)
    SELECT 'calendar', '', revision + 1 FROM link_clock WHERE true
    ON CONFLICT (domain, item) DO UPDATE SET revision = excluded.revision;
END;
