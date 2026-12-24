-- The side of the body a one-sided set worked, `left` or `right`, as the FIT
-- file's developer field `side` names it. NULL for a set that names none.
--
-- Every set stored before the column reads NULL until its file is parsed
-- again, which writes the side the file holds.
ALTER TABLE exercise_sets ADD COLUMN side TEXT;
