-- A power stream read every few seconds was summarised with each unread second
-- as nought, so its stored figures sat far below the ride's real power. Power
-- figures are now worked out with each reading held across the stream's usual
-- spacing, and the rows kept before that are dropped here for the owed pass to
-- write again from the stored streams, the library curves and the daily eFTP
-- following from them. A ride with no stored watts stream keeps its row: there
-- is nothing to work it out from.
DELETE FROM activity_curves
 WHERE kind = 'power'
   AND EXISTS (SELECT 1 FROM activity_streams s
                WHERE s.activity_id = activity_curves.activity_id AND s.kind = 'watts');
