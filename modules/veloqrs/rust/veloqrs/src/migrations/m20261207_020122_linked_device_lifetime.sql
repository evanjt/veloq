-- A link lapses 30 days after it was last renewed, and every connection
-- renews it. `renewed_at` is that renewal, in Unix seconds, set when a device
-- is paired and by each connection. A link that exists when this runs starts a
-- full life from now, so none lapses at the upgrade.
ALTER TABLE linked_devices ADD COLUMN renewed_at INTEGER;

UPDATE linked_devices SET renewed_at = CAST(strftime('%s', 'now') AS INTEGER);
