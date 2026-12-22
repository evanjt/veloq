-- The clusters of the evidence cache, so a light run can tell which cluster a
-- new activity joins and at what latitude its pool projects without decoding
-- the cache row. A copy of what the `evidence_cache` row holds, written and
-- cleared with it.
--
-- `projection_lat` is NULL for a cluster whose latitude the cache does not
-- know. A member's bounds are its `activities` row's, so only the id is kept.
CREATE TABLE IF NOT EXISTS evidence_clusters (
    sport TEXT NOT NULL,
    cluster INTEGER NOT NULL,
    projection_lat REAL,
    PRIMARY KEY (sport, cluster)
);

CREATE TABLE IF NOT EXISTS evidence_cluster_members (
    sport TEXT NOT NULL,
    cluster INTEGER NOT NULL,
    activity_id TEXT NOT NULL,
    PRIMARY KEY (sport, cluster, activity_id)
);
