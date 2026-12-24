-- Whether the sport on an edit row was set by a phone lift joining the row,
-- not by the athlete. Parting the lift clears a sport set so and puts the
-- source's back; a sport the athlete set is never cleared by a parting.
-- Zero on every row from before the column.
ALTER TABLE activity_edits ADD COLUMN joined INTEGER NOT NULL DEFAULT 0;
