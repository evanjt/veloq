-- The activity that moved a critical speed snapshot: the one activity dated on
-- the snapshot's day that holds a point the fit was drawn through. NULL when no
-- activity of that day holds one, when more than one does, and for every
-- snapshot stored before this, whose curve did not keep the fit's points.
ALTER TABLE pace_history ADD COLUMN activity_id TEXT;
