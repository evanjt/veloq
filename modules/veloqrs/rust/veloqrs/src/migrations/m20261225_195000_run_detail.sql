-- Which part of a job a run took, how large it was and where its time went.
-- A row written before this reads all three as not recorded.
ALTER TABLE job_run_log ADD COLUMN part TEXT;
ALTER TABLE job_run_log ADD COLUMN bytes INTEGER;
ALTER TABLE job_run_log ADD COLUMN phases TEXT;
ALTER TABLE job_runs ADD COLUMN part TEXT;
ALTER TABLE job_runs ADD COLUMN bytes INTEGER;
