-- The re-encode pass lists the activities whose original is a deflate FIT
-- body. Without an index it reads every stored body to find them.
CREATE INDEX IF NOT EXISTS idx_ride_originals_deflate_fit
    ON ride_originals(activity_id) WHERE body_codec = 'deflate' AND format = 'fit';

CREATE INDEX IF NOT EXISTS idx_ride_original_extras_deflate_fit
    ON ride_original_extras(activity_id) WHERE body_codec = 'deflate' AND format = 'fit';
