-- Every press a watch sent the phone, stored before the phone acknowledges it,
-- so a press acknowledged is a press on disk whatever lift it names: the live
-- one, one finished or discarded here, or one a second watch follows.
--
-- `src` is the watch install that made the press, empty for a field that
-- predates the tag, and `seq` its number, which counts per session and
-- install. A press sent again matches on its install, number, time `at` and
-- `meaning`. `activity` is the start of the watch activity it was made in.
-- `message` is the press as it came. `outcome` is what became of it: `applied`,
-- `held` when the engine had no set or no meaning for it, `repeat` for an
-- untagged number already taken, and `lost` on a `gap` row, which records the
-- numbers from `seq` that the watch let go and the phone never stored. `no`
-- keeps the order the phone took them in.
--
-- The rows belong to this handset and the watches it heard, so a backup never
-- carries them. Empty on every library from before the table.
CREATE TABLE strength_watch_press (
    no INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL,
    src TEXT NOT NULL DEFAULT '',
    seq INTEGER NOT NULL,
    at INTEGER NOT NULL,
    meaning TEXT NOT NULL,
    activity INTEGER,
    message TEXT NOT NULL,
    outcome TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    UNIQUE (session_id, src, seq, at, meaning)
);

-- The place number at which the phone last moved the set in hand, ended or
-- carried on the lift, which `address_no` held with the changes to what an
-- address names. `address_no` now holds only those, so a set the watch ended
-- before the phone moved on is kept. A row from before takes its address
-- number, so a press judged stale before the upgrade is judged stale after it.
ALTER TABLE strength_watch_link ADD COLUMN moved_no INTEGER NOT NULL DEFAULT 0;
UPDATE strength_watch_link SET moved_no = address_no;
