-- A ride with no route has no `activities` row, so the foreign key on
-- `kept_lap_means` refused its means. SQLite cannot drop a constraint, so the
-- table is rebuilt with every row kept. Removal clears the rows itself.
CREATE TABLE kept_lap_means_unkeyed (
    activity_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    start_index INTEGER NOT NULL,
    end_index INTEGER NOT NULL,
    avg_hr REAL,
    avg_power REAL,
    PRIMARY KEY (activity_id, direction, start_index, end_index)
);

INSERT INTO kept_lap_means_unkeyed
    (activity_id, direction, start_index, end_index, avg_hr, avg_power)
SELECT activity_id, direction, start_index, end_index, avg_hr, avg_power
FROM kept_lap_means;

DROP TABLE kept_lap_means;

ALTER TABLE kept_lap_means_unkeyed RENAME TO kept_lap_means;
