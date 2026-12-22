-- What a linked computer's write replaced, kept on its log row so the phone
-- can put it back.
--
-- `undo` holds the earlier state as JSON, or the reason the write cannot be
-- put back. `put_back_at` is when it was put back, in Unix seconds. Rows from
-- before the columns hold neither and read as not kept. A removed computer's
-- copy of its log carries both, so removing it keeps what it replaced.
ALTER TABLE remote_writes ADD COLUMN undo TEXT;
ALTER TABLE remote_writes ADD COLUMN put_back_at INTEGER;
ALTER TABLE removed_link_writes ADD COLUMN undo TEXT;
ALTER TABLE removed_link_writes ADD COLUMN put_back_at INTEGER;
