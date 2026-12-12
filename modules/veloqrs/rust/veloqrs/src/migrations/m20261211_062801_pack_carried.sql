-- Each backup destination's own record of the month packs it took.
--
-- `pack_state` says what the last run sealed for a month and whether every
-- destination the run reached holds it, which answers for the library and not
-- for one destination. A row here says one destination took the object a month
-- was sealed into: `target` is the server, folder or account the destination
-- wrote to when it took it, `key_id` the data key the object was sealed under,
-- and `rides` how many rides that object holds. A destination that missed a
-- month sealed again keeps the row of the older object it still holds.
--
-- A destination holds a month while its row names the key the month's state
-- row names and its target is the one the destination writes to now.
--
-- Empty on every library from before the table: no release sealed a pack.
CREATE TABLE pack_carried (
    destination TEXT NOT NULL,
    month TEXT NOT NULL,
    target TEXT NOT NULL,
    key_id BLOB NOT NULL,
    rides INTEGER NOT NULL,
    PRIMARY KEY (destination, month)
);
