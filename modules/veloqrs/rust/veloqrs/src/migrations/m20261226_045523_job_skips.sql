-- The failures the athlete chose to leave alone, one row per job and subject.
--
-- A job keeps asking for an activity whose work failed until it succeeds, and
-- lists it among its errors meanwhile. A row here takes the subject out of
-- that job's queue, its error count and its list, and Retry all leaves it out.
-- `subject` is the activity's id as the job's own store names it. `version` is
-- the activity's version at its source when it was left alone, so a new
-- version lifts the row. A row never deletes anything else; removing it asks
-- again.
--
-- Empty on every library from before the table: nothing was left alone.
CREATE TABLE IF NOT EXISTS job_skips (
    job TEXT NOT NULL,
    subject TEXT NOT NULL,
    skipped_at INTEGER NOT NULL,
    version TEXT,
    PRIMARY KEY (job, subject)
);

CREATE INDEX IF NOT EXISTS job_skips_subject ON job_skips (subject);
