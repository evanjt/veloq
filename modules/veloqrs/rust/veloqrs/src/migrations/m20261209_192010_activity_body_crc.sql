-- A check of each stored activity body.
--
-- `raw` is JSON text, and a changed digit in it still parses, so a flipped bit
-- reads as another distance, load or heart rate with no error. `raw_crc` is the
-- CRC-32 of the bytes of `raw`, set by every writer through one function and
-- checked by the body read, which treats a mismatch as a missing body. NULL
-- for a row written before the column and until the fill pass has run: a NULL
-- body is read unchecked.
ALTER TABLE activity_bodies ADD COLUMN raw_crc INTEGER;

CREATE INDEX IF NOT EXISTS idx_activity_bodies_unchecked
    ON activity_bodies(activity_id) WHERE raw_crc IS NULL;
