-- The heart rate and power a lap averaged over its ride's series, held past
-- the day the series is pruned. A re-cut lap takes them from here when the
-- series is gone, and a restore carries them with the ride.
CREATE TABLE kept_lap_means (
    activity_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    start_index INTEGER NOT NULL,
    end_index INTEGER NOT NULL,
    avg_hr REAL,
    avg_power REAL,
    PRIMARY KEY (activity_id, direction, start_index, end_index),
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);

-- Rides pruned before this table existed: their laps already carry the means.
INSERT OR IGNORE INTO kept_lap_means
    (activity_id, direction, start_index, end_index, avg_hr, avg_power)
SELECT sa.activity_id, sa.direction, sa.start_index, sa.end_index,
       MAX(sa.avg_hr), MAX(sa.avg_power)
FROM section_activities sa
WHERE (sa.avg_hr IS NOT NULL OR sa.avg_power IS NOT NULL)
  AND sa.activity_id IN (SELECT id FROM activities)
  AND NOT EXISTS (SELECT 1 FROM activity_streams s WHERE s.activity_id = sa.activity_id)
GROUP BY sa.activity_id, sa.direction, sa.start_index, sa.end_index;
