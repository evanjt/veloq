-- Every background run worth keeping, sync included, newest last: the history
-- the background jobs screen lists under what runs now.
--
-- `job_runs` keeps the last run of each job and is read as before. This log
-- keeps the runs before it. A sync that added nothing, changed nothing and did
-- not fail moves the last-run row and writes no row here, so moving between
-- screens does not fill it. The engine trims it to the newest runs and to a
-- bounded age on each append.
CREATE TABLE IF NOT EXISTS job_run_log (
    id INTEGER PRIMARY KEY,

    -- The job's token, as in `job_runs`, or sync.
    job TEXT NOT NULL,

    -- When the run started, in epoch milliseconds. Null for a run whose job
    -- does not say, and for every run carried over from `job_runs`.
    started_at INTEGER,

    -- When the run finished, in epoch milliseconds.
    finished_at INTEGER NOT NULL,

    -- complete, partial, failed, paused, stopped or deferred.
    outcome TEXT NOT NULL,

    handled INTEGER NOT NULL DEFAULT 0,
    added INTEGER NOT NULL DEFAULT 0,
    changed INTEGER NOT NULL DEFAULT 0,
    retired INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,

    -- What started a sync: launch, foreground, pull, navigation or schedule.
    -- Null for every other job.
    cause TEXT
);

CREATE INDEX IF NOT EXISTS idx_job_run_log_finished_at ON job_run_log (finished_at);

-- An upgraded library starts its history with the last run of each job.
INSERT INTO job_run_log (job, finished_at, outcome, handled, added, changed, retired, failed)
SELECT job, finished_at, outcome, handled, added, changed, retired, failed
FROM job_runs
ORDER BY finished_at, job;
