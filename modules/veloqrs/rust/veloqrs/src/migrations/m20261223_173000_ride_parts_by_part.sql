-- Finds the rides a source gave a part of without reading every ride.
CREATE INDEX IF NOT EXISTS idx_ride_parts_part_origin ON ride_parts(part, origin, activity_id);
