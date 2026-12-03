-- Whether the destination holds the month's sealed object.
--
-- A run stages a month and records it in `pack_state`; the destination has it
-- only once it is carried there. The row says which: 1 once carried, 0 while
-- the object is only staged. A run that seals a month again writes 0 for it,
-- and one that leaves it alone keeps the value it had.
--
-- Rows from before the column read 0: nothing was carried before it existed.
ALTER TABLE pack_state ADD COLUMN carried INTEGER NOT NULL DEFAULT 0;
