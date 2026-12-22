-- Whether the athlete accepted the steps read from a line's text, so the
-- recorder follows them. The reading itself is never stored: the engine runs
-- it on the text each time. Off on every line stored before the column.
ALTER TABLE week_plan_lines ADD COLUMN follow INTEGER NOT NULL DEFAULT 0;
