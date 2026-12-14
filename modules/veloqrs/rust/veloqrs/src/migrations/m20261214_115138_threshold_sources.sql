-- Dated thresholds from every source, each row under the source that gave it.
--
-- `source` is `athlete` for a figure the athlete set in Veloq, or the word of
-- the source kind that supplied it, such as `garmin` or `files`. Every row
-- before this was the athlete's. A sourced row holds from `effective_from`,
-- the moment the source said it, and a ride takes that source's newest row at
-- or before its own start, else its earliest after. The figures activity
-- files carried sat in one settings list until now; the open that runs this
-- moves them in under `files` and removes the list.

ALTER TABLE athlete_thresholds ADD COLUMN source TEXT NOT NULL DEFAULT 'athlete';

DROP INDEX IF EXISTS athlete_thresholds_dated;

CREATE UNIQUE INDEX IF NOT EXISTS athlete_thresholds_dated
    ON athlete_thresholds (source, sport_key, field, ifnull(effective_from, -9223372036854775808));
