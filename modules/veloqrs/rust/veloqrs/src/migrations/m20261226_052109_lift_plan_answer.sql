-- The plan entry a live lift answers, as its review chose it, kept apart from
-- the event and the line it was started from. `none` says it answered no
-- entry, `athlete:<line>` a line of the week plan and `source:<event>` an
-- event the source sent. Empty until the athlete chooses, so every session
-- from before the column answers the entry it was started from, as it did.
ALTER TABLE strength_sessions ADD COLUMN plan_answer TEXT DEFAULT NULL;
