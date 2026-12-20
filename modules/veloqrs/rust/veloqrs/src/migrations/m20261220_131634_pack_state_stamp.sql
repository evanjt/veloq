-- A stamp of everything a month's pack is made from, taken from the stored
-- cells without building the pack. A run whose stamp for a month matches this
-- one leaves the month as it was sealed. Null on every row from before the
-- column, which gathers once and saves its stamp.
ALTER TABLE pack_state ADD COLUMN stamp BLOB;
