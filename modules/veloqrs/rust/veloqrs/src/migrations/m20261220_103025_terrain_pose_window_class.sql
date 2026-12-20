-- One 3D pose per activity and window class, so a tall window that docks the
-- data as a side panel can hold a pose picked for its own frames beside the
-- one picked for the phone's.
--
-- The existing rows were all picked for the phone, so they become the
-- `sheet` class and are kept. A class with no row is chosen on first need.

CREATE TABLE activity_terrain_pose_by_class (
    activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,

    -- `sheet` or `panel`: the frames the pose was picked over.
    window_class TEXT NOT NULL DEFAULT 'sheet' CHECK (window_class IN ('sheet', 'panel')),

    -- Degrees clockwise from north the camera faces.
    bearing REAL NOT NULL,

    -- Degrees from looking straight down.
    pitch REAL NOT NULL,

    -- The rule, its frames and its grid that chose the pose.
    rule_version INTEGER NOT NULL,

    PRIMARY KEY (activity_id, window_class)
);

INSERT INTO activity_terrain_pose_by_class (activity_id, window_class, bearing, pitch, rule_version)
SELECT activity_id, 'sheet', bearing, pitch, rule_version FROM activity_terrain_pose;

DROP TABLE activity_terrain_pose;

ALTER TABLE activity_terrain_pose_by_class RENAME TO activity_terrain_pose;
