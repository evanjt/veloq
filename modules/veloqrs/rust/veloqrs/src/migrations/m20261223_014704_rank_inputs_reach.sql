-- Section trends and improvements count back only as far as their reach.
--
-- A section's improvement and trend compare its last efforts with the ones
-- before, and now leave out any effort more than about two years older than
-- the newest. `improvement_since` keeps the date of the oldest effort an
-- improvement compared, so a sheet can say how far back it went.
--
-- Every stored row was judged by the rule without the reach, so every section
-- is marked and its row is judged again on the first write or read.

ALTER TABLE section_rank_inputs ADD COLUMN improvement_since REAL;

INSERT OR IGNORE INTO section_rank_dirty (section_id) SELECT id FROM sections;
