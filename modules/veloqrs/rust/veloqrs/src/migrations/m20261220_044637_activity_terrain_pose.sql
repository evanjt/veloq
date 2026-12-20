-- The 3D bearing and pitch the engine chose for each activity, so the feed
-- card, its stand-in and the activity page all draw it at one angle.
--
-- Derived from the activity's track and the elevation tiles around it, so a
-- restore recomputes it and nothing backs it up. A row whose rule version is
-- not the build's own reads as absent and is chosen again.

CREATE TABLE IF NOT EXISTS activity_terrain_pose (
    activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,

    -- Degrees clockwise from north the camera faces.
    bearing REAL NOT NULL,

    -- Degrees from looking straight down.
    pitch REAL NOT NULL,

    -- The rule, its frames and its grid that chose the pose.
    rule_version INTEGER NOT NULL
);
