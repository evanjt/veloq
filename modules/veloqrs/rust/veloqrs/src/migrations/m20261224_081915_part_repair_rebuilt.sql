-- A part a library rebuild could not read, which its original may give back.
--
-- A track or series row that sat on a lost page is simply absent from the
-- rebuilt file, and an absent row has nothing to fail its check. `rebuilt`
-- marks the owed part as one the rebuild lost, so the repair pass reads a
-- missing row of that part as failed and works it down the ladder. A row
-- written by a reader that met a damaged part stays 0.
ALTER TABLE stored_part_repairs ADD COLUMN rebuilt INTEGER NOT NULL DEFAULT 0;
