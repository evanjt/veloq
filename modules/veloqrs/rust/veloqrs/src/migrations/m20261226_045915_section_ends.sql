-- The boundary records of the cut each section stands on, kept so the section's
-- page can say why each end of its line stops where it does. A record is the
-- JSON the detector's reason serialises to, with its place and the ids of the
-- sections beside it. The read picks the one nearest each end of the line.
--
-- Derived: the next detect writes it again, and no backup carries it. The
-- table starts empty and an empty table reads as no reason known.
CREATE TABLE section_ends (
    section_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    record TEXT NOT NULL,
    PRIMARY KEY (section_id, ord)
) WITHOUT ROWID;
