-- Whether the athlete typed the name a recording was saved with.
--
-- `name_typed` is 1 when the athlete changed the name field on the review
-- screen and 0 when the name is the suggestion they left alone. A recording
-- that joins an activity another source stored gives the athlete's name to it
-- only when this is 1, so a suggestion never renames the source's title. NULL
-- is every row from before the column: whether it was typed is read from the
-- name against the suggestion the app would have made.
ALTER TABLE recordings ADD COLUMN name_typed INTEGER;
