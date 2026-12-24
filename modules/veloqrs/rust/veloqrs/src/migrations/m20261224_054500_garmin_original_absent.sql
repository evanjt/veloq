-- The activities Garmin was asked for an original file and holds none for. A
-- mark of Garmin's own, apart from `original_absent` which says intervals.icu
-- holds none, so a ride both hold is asked of each source in turn.
CREATE TABLE IF NOT EXISTS garmin_original_absent (
    activity_id TEXT PRIMARY KEY,
    checked_at INTEGER NOT NULL
);

-- A Garmin ride intervals.icu does not hold could only have been marked by
-- Garmin's own answer, so carry those marks over and it is not asked again.
INSERT OR IGNORE INTO garmin_original_absent (activity_id, checked_at)
SELECT n.activity_id, n.checked_at
  FROM original_absent n
 WHERE EXISTS (SELECT 1 FROM ride_sources g WHERE g.activity_id = n.activity_id AND g.kind = 'garmin')
   AND NOT EXISTS (SELECT 1 FROM ride_sources i WHERE i.activity_id = n.activity_id AND i.kind = 'intervals');
