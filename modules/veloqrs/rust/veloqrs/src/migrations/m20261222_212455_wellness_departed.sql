-- The wellness days an intervals.icu account served that another account has
-- since replaced.
--
-- A day stamped here is the first account's. It stays, shown until the
-- connected account serves the day and replaces it, and the sync does not
-- count it as a day it holds. Null on every day from before the column, which
-- stays the connected account's.
ALTER TABLE wellness_intervals ADD COLUMN departed_at INTEGER;
