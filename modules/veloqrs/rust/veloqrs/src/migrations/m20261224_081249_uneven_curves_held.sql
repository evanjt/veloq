-- Curves worked out on the phone read an activity whose readings are unevenly
-- spaced far too low, and a pace best took one bad GPS fix as a record. Power
-- and heart rate readings are now held across a clock's usual gaps, one rule
-- for the curves and the zone times, and a step faster than a human could
-- travel breaks a pace effort. The rows kept before that are dropped here for
-- the owed pass to write again from the stored streams, the library curves
-- following from them. An activity with no stored stream for a curve keeps its
-- row: there is nothing to work it out from.
DELETE FROM activity_curves
 WHERE (kind IN ('power', 'hr', 'pace')
   AND EXISTS (SELECT 1 FROM activity_streams s
                WHERE s.activity_id = activity_curves.activity_id
                  AND s.kind = CASE activity_curves.kind
                                 WHEN 'power' THEN 'watts'
                                 WHEN 'hr' THEN 'heartrate'
                                 ELSE 'distance' END))
   OR (kind = 'pace'
       AND EXISTS (SELECT 1 FROM activity_streams s
                    WHERE s.activity_id = activity_curves.activity_id
                      AND s.kind = 'velocity_smooth'));
