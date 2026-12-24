-- What a pairing carried from the phone's row onto the partner's, as JSON: the
-- phone's edit fields the partner did not already hold, its labels the partner
-- lacked, and the plan lines that named it. Parting reads it to hand each back
-- to the phone's key, and clears it. NULL on every pair from before the
-- column, and a backup does not carry it.
ALTER TABLE lift_pairs ADD COLUMN carried TEXT;
