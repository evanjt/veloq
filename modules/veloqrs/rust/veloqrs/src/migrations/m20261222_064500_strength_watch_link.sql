-- The watch that follows the live strength session, one row per session.
--
-- `last_seq` is the last watch event applied, so an event the watch sends
-- again after a lost acknowledgement, or after the app restarted, is applied
-- once. `place_no` counts the phone's moves and `plan_rev` the plans made, so
-- an event made before a move is stale. `plan` is the plan as last made, in
-- its wire form, and `place` where the watch was last told it is, as JSON.
-- `owed` is what the phone has yet to send: 0 nothing, 1 a place, 2 a plan.
-- The state belongs to this handset and its watch, so a backup never carries
-- it. Empty on every library from before the table.
CREATE TABLE strength_watch_link (
    session_id TEXT PRIMARY KEY,
    last_seq INTEGER NOT NULL DEFAULT 0,
    place_no INTEGER NOT NULL DEFAULT 0,
    plan_rev INTEGER NOT NULL DEFAULT 0,
    plan TEXT NOT NULL DEFAULT '[]',
    place TEXT NOT NULL DEFAULT '{}',
    owed INTEGER NOT NULL DEFAULT 0
);
