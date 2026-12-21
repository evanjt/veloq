//! Scenario: a library whose only source is a Garmin key holds `src-garmin-`
//! rows and no census, and no intervals.icu credential names an athlete.
//!
//! Expected behaviour: the coverage reads count those rows and judge ranges by
//! how far the backfill has reached, the activity window reaches back to the
//! backfill's cursor, and a restored record naming a Garmin key waits for the
//! backfill to store that ride rather than being counted as lost.
