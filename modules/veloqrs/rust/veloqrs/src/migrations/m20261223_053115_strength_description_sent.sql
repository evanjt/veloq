-- The description an upload sent for a lift recorded on the phone, and the
-- notes it carried, so a file replacement can rewrite the sets summary there
-- only while intervals.icu still holds the text that was sent. NULL on every
-- session from before the columns and on one whose upload sent none.
ALTER TABLE strength_sessions ADD COLUMN description_sent TEXT;
ALTER TABLE strength_sessions ADD COLUMN description_sent_notes TEXT;
