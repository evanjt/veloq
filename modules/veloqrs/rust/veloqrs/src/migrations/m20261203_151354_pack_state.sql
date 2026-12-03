-- What the last ride pack run sealed for each calendar month.
--
-- A run reads the rides of a month, takes a digest of the bytes it would pack
-- and compares it with the row of that month, so a month that has not changed
-- is not sealed again. The row also holds what the manifest lists for the
-- month, the ride keys and the sealed object's length, so a run that changes
-- one month still lists every other. `key_id` names the data key the object
-- was sealed under: a month sealed under another key is sealed again.
--
-- One row per month. Empty on every library from before the table, which seals
-- every month on its first run.
CREATE TABLE pack_state (
    month TEXT PRIMARY KEY,
    key_id BLOB NOT NULL,
    digest BLOB NOT NULL,
    ride_keys TEXT NOT NULL,
    rides INTEGER NOT NULL,
    object_bytes INTEGER NOT NULL
);
