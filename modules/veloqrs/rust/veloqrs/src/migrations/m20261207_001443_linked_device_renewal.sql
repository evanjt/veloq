-- One device for each browser paired again after it lost its keys.
--
-- A browser that loses its stored certificate pairs with a new one, and until
-- now each pairing added a row, so one browser listed once per relink. The
-- links sharing a name and a kind are one device: the most recently connected
-- of them is kept, takes the earliest link date, and takes every connection and
-- write the others recorded. The others are removed. Every other row is kept.
CREATE TEMP TABLE linked_device_keep AS
SELECT d.id AS old_id,
       (SELECT k.id FROM linked_devices k
         WHERE k.name = d.name AND k.kind = d.kind
         ORDER BY COALESCE(k.last_seen_at, -1) DESC, k.created_at DESC, k.id DESC
         LIMIT 1) AS keep_id
FROM linked_devices d;

UPDATE linked_devices
SET created_at = (SELECT MIN(o.created_at) FROM linked_devices o
                   WHERE o.name = linked_devices.name AND o.kind = linked_devices.kind)
WHERE id IN (SELECT keep_id FROM linked_device_keep);

UPDATE linked_connections
SET device_id = (SELECT keep_id FROM linked_device_keep WHERE old_id = device_id)
WHERE device_id IN (SELECT old_id FROM linked_device_keep WHERE old_id != keep_id);

UPDATE remote_writes
SET device_id = (SELECT keep_id FROM linked_device_keep WHERE old_id = device_id)
WHERE device_id IN (SELECT old_id FROM linked_device_keep WHERE old_id != keep_id);

DELETE FROM linked_devices
WHERE id IN (SELECT old_id FROM linked_device_keep WHERE old_id != keep_id);

DROP TABLE linked_device_keep;
