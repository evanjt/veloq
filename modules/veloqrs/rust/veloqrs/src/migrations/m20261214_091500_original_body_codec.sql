-- How a kept original's body is stored: `deflate` is one raw deflate stream of
-- the file, `fit-columns` the container of `fit_columns`, which rebuilds the
-- file byte for byte. Rows kept before the column existed are deflate.
ALTER TABLE ride_originals ADD COLUMN body_codec TEXT NOT NULL DEFAULT 'deflate';
ALTER TABLE ride_original_extras ADD COLUMN body_codec TEXT NOT NULL DEFAULT 'deflate';
