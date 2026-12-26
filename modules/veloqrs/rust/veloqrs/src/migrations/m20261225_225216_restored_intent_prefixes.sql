-- A restore keyed a removed, deleted or lift intent under `ri_` ahead of its
-- section's id, and a second restore of the same record prefixed it again. Such
-- an intent is read by its section's plain id, so a prefixed one never matched
-- and the athlete's removal or lift was lost. Every leading `ri_` is stripped.
--
-- A plain row the library already holds wins over a prefixed copy, and of
-- several prefixed copies of one section the least prefixed stays. A named
-- intent keeps its single prefix, which is how a restored name is told from a
-- typed one.

DELETE FROM section_intents
WHERE (id, kind) IN (
    WITH RECURSIVE s(orig, kind, cur) AS (
        SELECT id, kind, id FROM section_intents
        WHERE kind IN ('disabled', 'deleted', 'lift') AND id LIKE 'ri\_%' ESCAPE '\'
        UNION ALL
        SELECT orig, kind, substr(cur, 4) FROM s WHERE cur LIKE 'ri\_%' ESCAPE '\'
    ),
    f AS (SELECT orig, kind, cur FROM s WHERE cur NOT LIKE 'ri\_%' ESCAPE '\')
    SELECT a.orig, a.kind FROM f a
    WHERE EXISTS (SELECT 1 FROM section_intents p WHERE p.id = a.cur AND p.kind = a.kind)
       OR EXISTS (SELECT 1 FROM f b WHERE b.cur = a.cur AND b.kind = a.kind
                                      AND length(b.orig) < length(a.orig))
);

UPDATE section_intents
SET id = (
    WITH RECURSIVE s(cur) AS (
        SELECT section_intents.id
        UNION ALL
        SELECT substr(cur, 4) FROM s WHERE cur LIKE 'ri\_%' ESCAPE '\'
    )
    SELECT cur FROM s WHERE cur NOT LIKE 'ri\_%' ESCAPE '\'
)
WHERE kind IN ('disabled', 'deleted', 'lift') AND id LIKE 'ri\_%' ESCAPE '\';
