-- What saving an ended lift by itself reads from the session. The account the
-- lift was started under, so a save made later under another account keeps it
-- on the phone. The name typed in its review, which the save uses. Whether its
-- ending was proved by a stop, rather than assumed from silence, which decides
-- how long it waits. The recording whose file a save could not write, which the
-- next open writes from the session and queues. Every session from before the
-- columns has no account, no typed name and no file owed, and reads as an
-- assumed ending, the longer wait.
ALTER TABLE strength_sessions ADD COLUMN account_id TEXT;
ALTER TABLE strength_sessions ADD COLUMN draft_name TEXT;
ALTER TABLE strength_sessions ADD COLUMN end_proved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE strength_sessions ADD COLUMN unwritten_recording TEXT;
