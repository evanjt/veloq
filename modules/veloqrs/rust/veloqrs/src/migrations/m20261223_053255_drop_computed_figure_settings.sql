-- The switch earlier builds kept for showing their own fitness, fatigue, form
-- and ramp rate, and the notice they kept of days that moved from those
-- figures to intervals.icu's. Veloq works none of them out, so nothing reads
-- either row.
DELETE FROM settings WHERE key IN ('veloq-use-computed-figures', '__fitness_source_change');
