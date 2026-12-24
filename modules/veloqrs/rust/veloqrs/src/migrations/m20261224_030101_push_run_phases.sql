-- When a push run started, and how long each of its phases took, so a run that
-- answered late says where its time went.
--
-- `started_ms` is the start in milliseconds since the epoch, beside `ts`, the
-- end in seconds. Each phase is its own duration in milliseconds: the fetch of
-- the detail body, storing and indexing the ride, the wait for the regroup
-- that settles its route, its section detection, and the ladder that writes
-- the sentence. A phase the run never reached is NULL, and so is every column
-- of a run recorded before this.
ALTER TABLE push_runs ADD COLUMN started_ms INTEGER;
ALTER TABLE push_runs ADD COLUMN fetch_ms REAL;
ALTER TABLE push_runs ADD COLUMN index_ms REAL;
ALTER TABLE push_runs ADD COLUMN regroup_ms REAL;
ALTER TABLE push_runs ADD COLUMN sections_ms REAL;
ALTER TABLE push_runs ADD COLUMN ladder_ms REAL;
