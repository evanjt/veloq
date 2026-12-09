-- Which source served a wellness day's resting heart rate, HRV, weight and
-- sleep: 'garmin' for a day a Garmin key filled, NULL for a day whose vitals
-- intervals.icu served or that holds none.
--
-- Empty on every library from before the column, and every existing day
-- reads as intervals.icu's.
ALTER TABLE wellness ADD COLUMN vitals_source TEXT;
