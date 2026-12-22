-- The rides this library removed itself, so a backup set holding a ride the
-- library lacks can tell a ride the athlete deleted from one a rebuild lost.
--
-- A removal writes the ride's id here in the step that deletes its row. A ride
-- with no row and no entry here is one this library may never have held, and
-- the only copy of it may sit in an older backup set. Empty on every library
-- from before the table, where a ride removed earlier reads as not known to
-- be removed.
CREATE TABLE removed_rides (
    activity_id TEXT PRIMARY KEY,
    removed_at INTEGER NOT NULL
);
