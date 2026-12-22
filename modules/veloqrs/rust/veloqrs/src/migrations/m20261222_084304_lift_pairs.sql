-- A phone lift and the recording of it from elsewhere it was paired with, one
-- row per phone recording. `partner_sets` holds the sets that recording had
-- before the phone's replaced them, written as a strength FIT, so parting
-- gives them back when its row keeps no file of its own. `parted_at` is when
-- the athlete parted the pair by hand: the ride door pairs a parted recording
-- with nothing again, and a pairing by hand clears it. Empty on every library
-- from before the table.
CREATE TABLE lift_pairs (
    recording_id TEXT PRIMARY KEY,
    partner_sets BLOB,
    parted_at INTEGER
);
