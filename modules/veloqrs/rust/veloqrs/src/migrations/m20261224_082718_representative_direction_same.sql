-- A route's chosen reference kept the direction it was measured as against
-- the representative before it, so a reversed one sat among the other
-- direction's attempts, or as a partial overlap left out of every best. The
-- representative is its own route's same direction, so the stored rows say so.
UPDATE activity_matches
   SET direction = 'same'
 WHERE direction IN ('reverse', 'partial')
   AND EXISTS (SELECT 1 FROM route_groups g
                WHERE g.id = activity_matches.route_id
                  AND g.representative_id = activity_matches.activity_id);
