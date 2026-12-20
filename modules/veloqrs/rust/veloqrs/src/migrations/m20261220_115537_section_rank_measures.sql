-- What ranking measured of each section from its riders' tracks, so the next
-- ranking reads a track only for a section whose line or passes changed.
--
-- Two of a section's rank features need the tracks of the rides that pass
-- it: where on each outing the line sits, and from how many directions the
-- rides arrive and leave. Every other feature comes from the line, the
-- passes and the dates. A row holds the two and a digest of what they were
-- measured from: the line, the proximity, each pass's indices and each
-- ride's stored track by its size. A row whose digest no longer matches is
-- measured again, so a stale row costs time and never a wrong score.
--
-- The table starts empty, and the first ranking after the upgrade fills it.

CREATE TABLE section_rank_measures (
    -- The section the measure describes.
    section_id TEXT PRIMARY KEY,

    -- SHA-256 of the inputs the measure was taken from.
    inputs BLOB NOT NULL,

    -- Mean share of each outing's roam at which the line sits.
    apex REAL NOT NULL,

    -- Effective number of directions the rides arrive from and leave by.
    converge REAL NOT NULL
) WITHOUT ROWID;
