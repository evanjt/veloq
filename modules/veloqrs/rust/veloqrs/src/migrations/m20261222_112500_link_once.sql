-- A link made for one sitting. `ends_at` is the Unix second it ends at whatever
-- happens, and `grace_until` the second it ends at when its connection has
-- closed, cleared by the next connection. Both are none for an ordinary link,
-- which is every link made before the choice existed.
ALTER TABLE linked_devices ADD COLUMN ends_at INTEGER;
ALTER TABLE linked_devices ADD COLUMN grace_until INTEGER;
