-- Where a lift's owed file replacement stands when intervals.icu did not take
-- it. `file_replace_attempts` counts the tries made at the current revision,
-- `file_replace_next_at` is the epoch millisecond before which it is not sent
-- again, and `file_replace_parked` is the reason a refusal retrying cannot
-- change stopped it, NULL while it is still sent. A correction clears all
-- three. 0, NULL and NULL on every session from before the columns.
ALTER TABLE strength_sessions ADD COLUMN file_replace_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE strength_sessions ADD COLUMN file_replace_next_at INTEGER;
ALTER TABLE strength_sessions ADD COLUMN file_replace_parked TEXT;
