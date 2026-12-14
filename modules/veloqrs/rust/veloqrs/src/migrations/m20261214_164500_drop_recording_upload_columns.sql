-- A recording holds only what the phone recorded. Where its ride's upload has
-- got, to which target and under which reference is the ride's `ride_uploads`
-- row, which every read and write of the upload has used since that table
-- took the rows over, so the columns the recording kept beside it go.
DROP INDEX IF EXISTS idx_recordings_upload_status;

ALTER TABLE recordings DROP COLUMN upload_status;
ALTER TABLE recordings DROP COLUMN retry_count;
ALTER TABLE recordings DROP COLUMN last_attempt_at;
ALTER TABLE recordings DROP COLUMN last_error;
ALTER TABLE recordings DROP COLUMN intervals_activity_id;
ALTER TABLE recordings DROP COLUMN engine_reconciled;
ALTER TABLE recordings DROP COLUMN rpe_sent;
ALTER TABLE recordings DROP COLUMN upload_in_doubt;
