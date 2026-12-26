-- A set's key, which a watch press names it by, so a set inserted, moved or
-- removed on the phone never sends a press to another set. A key is given once
-- and never reused in its session: `next_set_key` is the one the next set
-- takes, apart from the sets, since the highest key plus one would give a
-- removed set's key to a new one.
--
-- `done_edited_at`, `reps_edited_at` and `weight_edited_at` are when the phone
-- last ticked or reopened the set, set its count and set its weight. A watch
-- press about the same thing made before it is the older word and loses. A
-- value carried down from the set above stamps nothing.
--
-- The strength tables are newer than every shipped release, so an upgrade
-- from one meets them empty. A library that holds sets gives each a key in its
-- stored order, and leaves the edit times empty.
ALTER TABLE strength_session_sets ADD COLUMN set_key INTEGER NOT NULL DEFAULT 0;
ALTER TABLE strength_session_sets ADD COLUMN done_edited_at INTEGER;
ALTER TABLE strength_session_sets ADD COLUMN reps_edited_at INTEGER;
ALTER TABLE strength_session_sets ADD COLUMN weight_edited_at INTEGER;
ALTER TABLE strength_sessions ADD COLUMN next_set_key INTEGER NOT NULL DEFAULT 1;

UPDATE strength_session_sets
SET set_key = (
    SELECT COUNT(*) FROM strength_session_sets AS earlier
    WHERE earlier.session_id = strength_session_sets.session_id
      AND (earlier.exercise_position < strength_session_sets.exercise_position
           OR (earlier.exercise_position = strength_session_sets.exercise_position
               AND earlier.set_index <= strength_session_sets.set_index))
);

UPDATE strength_sessions
SET next_set_key = 1 + COALESCE(
    (SELECT MAX(set_key) FROM strength_session_sets WHERE session_id = strength_sessions.id),
    0
);

-- The sets the phone removed while a watch followed the lift, each with its
-- key, name and figures, so a press the watch made for one is held with what
-- the set was. A JSON list, empty until a set is removed.
ALTER TABLE strength_watch_link ADD COLUMN kept TEXT NOT NULL DEFAULT '[]';
