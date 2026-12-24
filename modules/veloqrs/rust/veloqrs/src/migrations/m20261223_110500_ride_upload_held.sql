-- An upload a join or a held check closed under the reference intervals.icu
-- already held reads `state = 'uploaded'` like one a send landed, and its
-- `upstream_ref` is another file's id. `held` says nothing was sent: the
-- reference is the activity another source brought, not this ride's own file.
-- Rows already stored read as sent, since nothing recorded the difference.
ALTER TABLE ride_uploads ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
