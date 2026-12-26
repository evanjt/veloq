-- Whether intervals.icu has the ride's planned-workout pairing. A manual entry
-- is created without it, so the pairing goes up as its own request on the
-- activity the create made, the way the effort does. A file upload carries it
-- in the request and is marked sent when it lands. Rows already stored read as
-- not sent, so a pairing still owed at the upgrade is set once more.
ALTER TABLE ride_uploads ADD COLUMN paired_sent INTEGER NOT NULL DEFAULT 0;
