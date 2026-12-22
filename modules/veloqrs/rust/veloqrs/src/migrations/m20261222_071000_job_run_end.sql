-- Why each run ended and how many items it left owed, on the last run of each
-- job and on every run in the history.
--
-- `ended_because` is a token the engine owns: finished, dayShareSpent,
-- serverWait, offline, stopped, appClosed, outOfReach, or error: followed by
-- the reason the failure reads as. `items_left` counts what the run left for a
-- later one. Both stay null on a run written before they were kept, which the
-- app reads as not known.
ALTER TABLE job_runs ADD COLUMN ended_because TEXT;
ALTER TABLE job_runs ADD COLUMN items_left INTEGER;
ALTER TABLE job_run_log ADD COLUMN ended_because TEXT;
ALTER TABLE job_run_log ADD COLUMN items_left INTEGER;
