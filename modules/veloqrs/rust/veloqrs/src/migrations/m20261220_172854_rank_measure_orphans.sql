-- A ranking used to drop the measures of sections no longer stored by reading
-- every measure against every section. A measure now leaves with its section,
-- by a trigger made on every open, and the ones a deletion left behind before
-- this version go here, once.

DELETE FROM section_rank_measures WHERE section_id NOT IN (SELECT id FROM sections);
