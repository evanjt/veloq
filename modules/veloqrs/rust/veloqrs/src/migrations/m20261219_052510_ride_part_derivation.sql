-- Which version of the code derived each part of a ride.
--
-- `derivation` is the version `persistence/derivation.rs` held for the part
-- when it was written. 0 means the part was written before versions were
-- recorded, which is every row an upgraded library already holds.
ALTER TABLE ride_parts ADD COLUMN derivation INTEGER NOT NULL DEFAULT 0;
