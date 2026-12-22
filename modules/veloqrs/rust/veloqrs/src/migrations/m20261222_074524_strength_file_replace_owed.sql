-- Whether intervals.icu owes a lift recorded on the phone a new copy of its
-- file. A correction of a finished lift whose upload has landed counts it up
-- by one, and a replacement that lands sets it back to 0 only while it still
-- holds the count the replacement was built at, so a correction made while
-- one is on its way is sent again. 0 on every session from before the column.
ALTER TABLE strength_sessions ADD COLUMN file_replace_owed INTEGER NOT NULL DEFAULT 0;
