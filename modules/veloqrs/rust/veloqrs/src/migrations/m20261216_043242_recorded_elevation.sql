-- Clear every stored climb best so the backfill measures each activity on the
-- elevation its device recorded.
--
-- A track's elevation is the series its device recorded. Earlier builds stored
-- upstream's corrected series where one existed and named it in
-- `gps_tracks.elevation_source` as 1. From this version that value marks the
-- track as owed the recorded series: it offers no elevation until it has
-- settled, so the rows measured from the corrected one go. No point, time or
-- section moves here. The ask count of those tracks is reset by a hook, since
-- the column it lives in is added by one.

DELETE FROM activity_climb_bests;
