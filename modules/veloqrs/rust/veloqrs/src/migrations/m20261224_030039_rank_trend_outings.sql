-- A section's trend counts outings and reads their scatter.
--
-- The stored trend was the median of the last three passes against the three
-- before, past a fixed two per cent, with every lap of an outing a pass of its
-- own. It is now one time per activity, the last three outings against up to
-- nine before, and shows only a change past the series' own scatter.
--
-- Every stored row was judged by the old rule, so every section is marked and
-- its row is judged again on the first write or read. No row is dropped and no
-- column changes.

INSERT OR IGNORE INTO section_rank_dirty (section_id) SELECT id FROM sections;
