-- What each run touched: the activities, files and other items it took on,
-- added, changed, removed, failed or skipped, under the run's key.
--
-- A run kept only its counts before, so the history could say a pass changed
-- 40 activities and never which. Items are written with the run, in its
-- savepoint, and go when the run leaves the history. A run caps each role at
-- 500 items, and its counts stay the true totals.
--
-- A change a ledger holds by run key, a section's included, is read from the
-- ledger and never written here.
CREATE TABLE IF NOT EXISTS job_run_items (
    -- The run's key, as `job_run_log.run_key`.
    run_key TEXT NOT NULL,

    -- trigger, added, changed, removed, failed or skipped.
    role TEXT NOT NULL,

    -- activity, section, file, recording, month, import or index.
    item_kind TEXT NOT NULL,

    -- The item's own id: an activity's key, a file's name, a month as YYYY-MM.
    item_id TEXT NOT NULL,

    -- Which part of the item the row is about, so one activity can appear once
    -- for each part a run repaired. Empty when the row is about the whole item.
    detail TEXT NOT NULL DEFAULT '',

    -- What the item was called when the run touched it, shown only when the
    -- library no longer opens it.
    label TEXT,

    -- Why it failed or was skipped, as the token of a run's end.
    reason TEXT,

    PRIMARY KEY (run_key, role, item_kind, item_id, detail)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_job_run_items_item ON job_run_items (item_kind, item_id);

-- What arrived to start a run and what it passed over, counted beside the
-- other roles. Null for a run that did not record its items, every run from
-- before this included.
ALTER TABLE job_runs ADD COLUMN arrived INTEGER;
ALTER TABLE job_runs ADD COLUMN skipped INTEGER;
ALTER TABLE job_run_log ADD COLUMN arrived INTEGER;
ALTER TABLE job_run_log ADD COLUMN skipped INTEGER;
