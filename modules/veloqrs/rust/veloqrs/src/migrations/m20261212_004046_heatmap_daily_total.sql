-- The day's total moving time beside its longest session. The calendar shades
-- a day by its total, so the row carries the total it was shaded by. The
-- table is a cache of activity_metrics: the open after this migration
-- recomputes every row, total and level together.
ALTER TABLE activity_heatmap ADD COLUMN total_duration INTEGER NOT NULL DEFAULT 0;
