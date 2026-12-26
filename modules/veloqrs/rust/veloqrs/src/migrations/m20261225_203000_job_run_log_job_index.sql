-- The history trims the job it writes, newest first, so the trim reads one
-- job's rows in order and no other job's.
CREATE INDEX IF NOT EXISTS idx_job_run_log_job_finished ON job_run_log (job, finished_at, id);
