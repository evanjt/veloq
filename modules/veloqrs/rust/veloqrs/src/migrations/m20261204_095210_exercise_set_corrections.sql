-- The exercise the athlete chose for a set of a watch-recorded session.
--
-- `exercise_sets` is read back from the watch's file, so a re-parse after a
-- derived-data clear, a decoder fix or a reinstall writes the watch's label
-- again. A correction is the athlete's own row, kept here and written onto the
-- set after every parse. `from_category` and `from_name` are what the file
-- said, so a revert and the line that shows the watch's label need no second
-- parse; `from_name` and `exercise_name` are NULL for a set with no name.
--
-- One row per corrected set. Empty on every library from before the table.
CREATE TABLE exercise_set_corrections (
    activity_id TEXT NOT NULL,
    set_order INTEGER NOT NULL,
    from_category INTEGER NOT NULL,
    from_name INTEGER,
    exercise_category INTEGER NOT NULL,
    exercise_name INTEGER,
    corrected_at INTEGER NOT NULL,
    PRIMARY KEY (activity_id, set_order)
);

CREATE INDEX idx_exercise_set_corrections_activity
    ON exercise_set_corrections (activity_id);
