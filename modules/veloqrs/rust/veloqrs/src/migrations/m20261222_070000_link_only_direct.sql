-- Whether a linked client is to be reached only directly.
--
-- A client that connects only directly says so in its hello, and the phone
-- keeps it with the link so it never waits for that client in a relay room.
-- Every link made before the choice existed is not only-direct.
ALTER TABLE linked_devices ADD COLUMN only_direct INTEGER NOT NULL DEFAULT 0;
