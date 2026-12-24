-- Figures an activity file carried were kept under the files source whatever
-- held the file. A figure whose activity is held by Garmin and by no imported
-- file moves to Garmin, so Garmin's place in the order and its removal reach
-- it. The activity is the one whose start the figure is dated at. A figure
-- that would collide with a Garmin row of the same date stays where it is.

UPDATE OR IGNORE athlete_thresholds SET source = 'garmin'
WHERE source = 'files'
  AND effective_from IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM activity_bodies b
      JOIN ride_sources g ON g.activity_id = b.activity_id AND g.kind = 'garmin'
      WHERE b.date = athlete_thresholds.effective_from
  )
  AND NOT EXISTS (
      SELECT 1 FROM activity_bodies b
      JOIN ride_sources f ON f.activity_id = b.activity_id AND f.kind = 'file'
      WHERE b.date = athlete_thresholds.effective_from
  );

UPDATE OR IGNORE profile_values SET source = 'garmin'
WHERE source = 'files'
  AND EXISTS (
      SELECT 1 FROM activity_bodies b
      JOIN ride_sources g ON g.activity_id = b.activity_id AND g.kind = 'garmin'
      WHERE b.date = profile_values.seen_at
  )
  AND NOT EXISTS (
      SELECT 1 FROM activity_bodies b
      JOIN ride_sources f ON f.activity_id = b.activity_id AND f.kind = 'file'
      WHERE b.date = profile_values.seen_at
  );
