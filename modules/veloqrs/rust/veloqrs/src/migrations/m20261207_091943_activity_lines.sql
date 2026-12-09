-- The line each activity is drawn with when many are drawn together.
--
-- The stored signature is capped at 100 vertices, which strays from the track
-- by tens of metres on a long ride. This line is the track thinned to the
-- tolerance a whole-collection layer draws at, with no cap. It is computed
-- from the track, so a delete of the table costs time and nothing else. A row
-- with no vertices marks a track that yields no line, so the backfill does not
-- retry it. The rows are written when a track is stored, and the ones an
-- upgrade leaves absent are written by a pass that runs after the library opens.

CREATE TABLE IF NOT EXISTS activity_lines (
    activity_id TEXT PRIMARY KEY,
    polyline BLOB NOT NULL,
    vertex_count INTEGER NOT NULL,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
);
