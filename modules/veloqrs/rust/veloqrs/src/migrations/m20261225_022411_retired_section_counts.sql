-- The retired screen's two figures, how many sections the ledger lists as
-- retired and how many of them hold an archived row, were found per retired
-- section on every read of the routes screen. Each section's standing is now
-- kept, and the two figures with it.
--
-- The triggers that keep both are made by `ensure_retired_section_counts` on
-- every open: they read `sections`, and a rebuild of `sections` must drop
-- every trigger that names it before the rename.

-- A retired section, and whether the ledger holds an archived row for it.
CREATE TABLE IF NOT EXISTS retired_section_ids (
    section_id TEXT PRIMARY KEY,
    archived INTEGER NOT NULL
) WITHOUT ROWID;

-- How many retired sections hold an archived row, and how many do not.
CREATE TABLE IF NOT EXISTS retired_section_counts (
    archived INTEGER PRIMARY KEY,
    n INTEGER NOT NULL
);
