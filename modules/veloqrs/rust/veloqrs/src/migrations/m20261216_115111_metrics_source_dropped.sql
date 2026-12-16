-- Who scored a ride is named by its `ride_parts` rows alone, so the column and
-- the body key that also named it go. A rewritten body loses its check, which
-- the next fill gives it again.
UPDATE activity_bodies
SET raw = json_remove(raw, '$.metrics_source'), raw_crc = NULL
WHERE json_valid(raw) AND json_type(raw, '$.metrics_source') IS NOT NULL;

ALTER TABLE activity_metrics DROP COLUMN metrics_source;
