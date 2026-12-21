//! Scenario: the insights panel has to date the last wellness sync so a stale
//! form reading can be dropped and explained rather than vanishing.
//!
//! Expected behaviour: `latest_wellness_date` answers the newest stored date,
//! and `None` on an empty table, without reading a row's CTL or ATL.
