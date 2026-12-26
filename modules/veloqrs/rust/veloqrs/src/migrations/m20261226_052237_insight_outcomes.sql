-- Which insights the list showed or left out, and why, kept for the full log.
--
-- One row per card of a stored batch: `batch` numbers the batches, `at_ms` is
-- when it was stored, `run_key` the run that stored it when one did.
-- `category`, `message_key` and `args` (JSON) name the card; `section_id` or
-- `route_id` and `sport_type` say what it is about. `kept` is 1 for a card the
-- list showed, 0 for one left out, and `reason` is the key of the rule that
-- left it out. `score` is the ranking's total, null where the card was gated
-- before scoring.
--
-- The table starts empty: nothing from before it is written back. The newest
-- 200 rows are kept, and a sign-out empties it.
CREATE TABLE insight_outcomes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch INTEGER NOT NULL,
    at_ms INTEGER NOT NULL,
    run_key TEXT,
    category TEXT NOT NULL,
    message_key TEXT NOT NULL,
    args TEXT NOT NULL DEFAULT '[]',
    section_id TEXT,
    route_id TEXT,
    sport_type TEXT,
    kept INTEGER NOT NULL,
    reason TEXT,
    score REAL
);

CREATE INDEX idx_insight_outcomes_batch ON insight_outcomes (batch);
