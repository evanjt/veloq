-- The phone recordings whose FIT has been read for the series and clock an
-- earlier save left out, so a file that cannot give them is read once and not
-- at every open.
CREATE TABLE phone_series_checked (
    activity_id TEXT PRIMARY KEY NOT NULL
);
