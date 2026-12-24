-- The key each ride that joined another went under, so an address naming the
-- key that went opens the row that stays.
--
-- A merge writes the key that went and the key it joined in the step that
-- moves the ride's holders. A key stored again is a ride again: storing a row
-- or a body under it deletes its entry here and its entry in `removed_rides`,
-- so a ride later lost without a removal is held back, not read as removed on
-- purpose. Empty on every library from before the table.
CREATE TABLE merged_rides (
    gone_key TEXT PRIMARY KEY,
    kept_key TEXT NOT NULL
);
CREATE INDEX merged_rides_kept ON merged_rides (kept_key);

CREATE TRIGGER stored_again_activities AFTER INSERT ON activities
BEGIN
    DELETE FROM removed_rides WHERE activity_id = NEW.id;
    DELETE FROM merged_rides WHERE gone_key = NEW.id;
END;

CREATE TRIGGER stored_again_bodies AFTER INSERT ON activity_bodies
BEGIN
    DELETE FROM removed_rides WHERE activity_id = NEW.activity_id;
    DELETE FROM merged_rides WHERE gone_key = NEW.activity_id;
END;
