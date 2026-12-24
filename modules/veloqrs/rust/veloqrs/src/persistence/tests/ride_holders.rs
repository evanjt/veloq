//! The intervals.icu link of a held ride: a key this library minted is refused,
//! and a real id links.

use super::*;
use crate::persistence::PersistentEngine;

/// Scenario: a ride is linked to intervals.icu by a key this library minted,
/// a recording's or a file's, and then by a real id.
///
/// Expected behaviour: the minted keys are refused and write nothing, and the
/// real id links.
#[test]
fn an_intervals_link_refuses_a_key_minted_here() {
    let engine = PersistentEngine::in_memory().unwrap();
    let db = &engine.db;

    for minted in ["local-recording-r1", "src-file-ab12", "src-garmin-7001"] {
        assert!(!link_intervals(db, "src-garmin-7001", minted, 1).unwrap());
        record(db, "src-garmin-7001", SourceKind::Intervals, "", minted, 1).unwrap();
        assert_eq!(intervals_holder(db, minted).unwrap(), None, "{minted}");
    }
    assert_eq!(intervals_ref_of(db, "src-garmin-7001"), None);

    assert!(link_intervals(db, "src-garmin-7001", "i900", 1).unwrap());
    assert_eq!(
        intervals_ref_of(db, "src-garmin-7001").as_deref(),
        Some("i900")
    );
}
