-- The athlete's answer to the question a watch's file raises about a lift: it
-- holds a finished set the phone does not ('kept' the phone's sets, 'added'
-- the watch's set), and the key of the file's extra sets the answer was given
-- for, so the same file never asks again, through an unpair, a re-pair or a
-- restore. NULL while the question is open or was never raised.
ALTER TABLE lift_pairs ADD COLUMN watch_answer TEXT;
ALTER TABLE lift_pairs ADD COLUMN watch_answer_key TEXT;
