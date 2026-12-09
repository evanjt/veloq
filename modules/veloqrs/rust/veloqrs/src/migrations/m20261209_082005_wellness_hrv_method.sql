-- How a wellness day's HRV was measured: 'rmssd', 'sdnn' or NULL when the
-- source did not say. The two do not compare, so a trend reads the days of
-- one method only.
--
-- Empty on every library from before the column, and every existing day
-- reads as it did.
ALTER TABLE wellness ADD COLUMN hrv_method TEXT;
