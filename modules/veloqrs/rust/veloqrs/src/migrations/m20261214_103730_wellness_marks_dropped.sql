-- The shown day names where each figure came from in the `*_from` columns,
-- and which days intervals.icu served is the rows of `wellness_intervals`.
-- The two marks that stood in for those, which no reader uses, go.
ALTER TABLE wellness DROP COLUMN vitals_source;
ALTER TABLE wellness DROP COLUMN sleep_source;
