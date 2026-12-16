-- Every table names a source by the one word the library's sources store it
-- under: `files` for an imported file, `phone` for a recording,
-- `health_connect` and `apple_health` for the two health stores. Holders,
-- kept originals and the files set aside beside them were written with
-- `file`, `recording`, `health-connect` and `apple-health` by development
-- builds, and are rewritten here.
--
-- A holder is keyed by its kind, so a rewritten holder that meets one already
-- stored under the new word is left behind by the update and deleted: the
-- ride is still held, by the row that was there first.

DROP TRIGGER IF EXISTS library_sources_linked_file;

UPDATE OR IGNORE ride_sources
SET kind = CASE kind
               WHEN 'file' THEN 'files'
               WHEN 'health-connect' THEN 'health_connect'
               WHEN 'apple-health' THEN 'apple_health'
           END
WHERE kind IN ('file', 'health-connect', 'apple-health');

DELETE FROM ride_sources WHERE kind IN ('file', 'health-connect', 'apple-health');

UPDATE ride_originals
SET source = CASE source
                 WHEN 'file' THEN 'files'
                 WHEN 'recording' THEN 'phone'
                 WHEN 'health-connect' THEN 'health_connect'
                 WHEN 'apple-health' THEN 'apple_health'
             END
WHERE source IN ('file', 'recording', 'health-connect', 'apple-health');

UPDATE ride_original_extras
SET source = CASE source
                 WHEN 'file' THEN 'files'
                 WHEN 'recording' THEN 'phone'
                 WHEN 'health-connect' THEN 'health_connect'
                 WHEN 'apple-health' THEN 'apple_health'
             END
WHERE source IN ('file', 'recording', 'health-connect', 'apple-health');

-- A file a stored ride was read from, or linked into a ride the library
-- already held, connects files.
CREATE TRIGGER IF NOT EXISTS library_sources_linked_file
AFTER INSERT ON ride_sources WHEN NEW.kind = 'files'
BEGIN
    INSERT INTO library_sources (kind, enabled, added_at)
    VALUES ('files', 1, CAST(strftime('%s', 'now') AS INTEGER))
    ON CONFLICT(kind) DO UPDATE SET
        enabled = 1, removed_at = NULL, added_at = excluded.added_at
    WHERE NOT enabled;
END;

-- A holder's kind is now the word `library_sources` uses, so `source_kind`
-- is the kind itself.
DROP VIEW IF EXISTS ride_holders;

CREATE VIEW IF NOT EXISTS ride_holders AS
SELECT h.activity_id,
       h.kind,
       h.kind AS source_kind,
       h.account_ref,
       h.upstream_ref,
       h.first_seen,
       h.gone_at,
       CASE WHEN h.gone_at IS NULL
                 AND ls.enabled
                 AND (h.account_ref = '' OR ls.account_ref = h.account_ref)
            THEN 1 ELSE 0 END AS connected
FROM ride_sources h
LEFT JOIN library_sources ls ON ls.kind = h.kind;
