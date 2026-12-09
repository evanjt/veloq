-- The relay and STUN server a link was made at.
--
-- A client that runs its own relay names it in its invitation, and the phone
-- meets it there. The reconnect room of that link is on the same relay, so the
-- address is kept with the link. Both columns are empty for every link made
-- before the choice existed, and for a link made at the default addresses,
-- which follow the phone's own setting.
ALTER TABLE linked_devices ADD COLUMN relay TEXT;
ALTER TABLE linked_devices ADD COLUMN stun TEXT;
