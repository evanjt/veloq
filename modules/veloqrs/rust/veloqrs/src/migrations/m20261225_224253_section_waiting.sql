-- What a section's line is waiting on: a redraw its pin holds back, or a
-- change the identity debounce is still counting. Derived: the catalogue
-- transaction writes it from the detect's held report and the registry's
-- pending ledger, so a library from any earlier release starts with no rows
-- and fills at its next detection.
--
-- `kind` is held_redraw, held_ground, pending_recut or pending_removal.
-- `length_m` is the length the line would take, null for a removal; the
-- two moves are how far its start and end would go, along the line as it
-- stands. `first_seen_at` is the unix second the row was first written.
CREATE TABLE IF NOT EXISTS section_waiting (
    section_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    length_m REAL,
    start_move_m REAL,
    end_move_m REAL,
    confirmations INTEGER,
    needed INTEGER,
    first_seen_at INTEGER NOT NULL,
    PRIMARY KEY (section_id, kind)
) WITHOUT ROWID;
