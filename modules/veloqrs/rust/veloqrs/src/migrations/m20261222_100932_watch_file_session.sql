-- The Veloq session a watch's strength file names, kept on the row the file
-- was stored as, so the phone's later save of that lift joins the row by the
-- session. A Garmin pull keeps no original to read it from again. Empty on
-- every row stored before the column.
ALTER TABLE ride_identity ADD COLUMN watch_session_id TEXT;
