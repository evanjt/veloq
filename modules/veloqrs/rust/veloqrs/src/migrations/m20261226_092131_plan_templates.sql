-- The athlete's saved plans: weeks of sessions and notes kept for reuse, laid
-- down on any weeks later. `entries` is versioned JSON holding the number of
-- weeks and each entry with its week number, its weekday or none for any day,
-- its fields and a full copy of its workout, so a change to a saved workout
-- never changes a saved plan. A body of a version this build does not know is
-- kept byte for byte. The athlete wrote them, so the table is a record and
-- travels with a backup. No linked read shows it, so a write marks nothing in
-- the change feed. Empty on every library from before the table.
CREATE TABLE IF NOT EXISTS plan_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    entries TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
