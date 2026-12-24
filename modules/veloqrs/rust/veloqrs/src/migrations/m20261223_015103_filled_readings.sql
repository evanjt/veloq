-- A reading a second recording of a ride filled, where the ride held none.
--
-- A ride recorded twice, on a phone with no strap and on a watch with one,
-- takes the heart rate the watch read, laid on the ride's own samples at the
-- lag the series both recordings carry give. The reading names the source it
-- came from and that lag, which the ride's series stamp cannot say, since the
-- rest of its series came from the other recording. A reading the ride's own
-- source gave carries neither. Every stored row is one of those.

ALTER TABLE activity_streams ADD COLUMN filled_from TEXT;
ALTER TABLE activity_streams ADD COLUMN filled_lag INTEGER;
