-- Whether a set of a strength session was filled from the file a watch saved
-- for the same lift, because the phone never heard the press that ended it.
-- Such a set takes the file's time and the plan's reps and weight. Every set
-- stored before the column was done on the phone or left undone, so it is 0.
ALTER TABLE strength_session_sets ADD COLUMN from_watch_file INTEGER NOT NULL DEFAULT 0;
