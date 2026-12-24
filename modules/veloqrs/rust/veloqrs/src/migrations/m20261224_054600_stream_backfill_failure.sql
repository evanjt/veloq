-- Why the stream backfill's last ask failed.
--
-- `failure` holds the reason token of an ask that failed for a cause the
-- athlete can read, so the job's error list names the activity and says why.
-- An ask that came back with nothing to store is no failure and leaves it
-- empty, as does every row from before the column.
ALTER TABLE activity_stream_backfill ADD COLUMN failure TEXT;
