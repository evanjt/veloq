-- The length of the running rest, copied from the planned rest when a tick
-- starts it and moved by the athlete while it runs. NULL where no tick set
-- one: the rest then lasts its planned length.
ALTER TABLE strength_sessions ADD COLUMN rest_target_secs INTEGER;
