//! Scenario: a ride with no connector behind it keeps its original file.
//!
//! Expected behaviour: the bytes come back exactly, the stored body is smaller
//! than the file, a second keep under the same key stores one row, a drop
//! leaves nothing to read, a damaged body reads as absent, and `clear` empties
//! the table.

use super::{
    OriginalState, drop_original, extra_originals_of, keep_fuller, keep_original, lost_originals,
    original_lost_since, original_of, originals_bytes, settle_lost_originals, settle_original,
};
use crate::persistence::PersistentEngine;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

fn rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT count(*) FROM ride_originals", [], |r| r.get(0))
        .expect("count")
}

/// The fixture ride repeated, so the file is long enough to compress.
fn long_fit() -> Vec<u8> {
    crate::fit::recorded_ride_fit().repeat(40)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_original_comes_back_byte_for_byte_and_is_stored_smaller() {
    let engine = engine();
    let fit = long_fit();
    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);

    keep_original(&engine.db, "src-1", "import", "fit", &fit, 10).unwrap();

    assert_eq!(original_of(&engine.db, "src-1").unwrap(), Some(fit.clone()));
    let stored = originals_bytes(&engine.db).unwrap();
    assert!(
        stored > 0 && stored < fit.len() as i64,
        "{stored} of {}",
        fit.len()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn keeping_twice_under_one_key_stores_one_row_with_the_later_bytes() {
    let engine = engine();
    keep_original(&engine.db, "src-1", "import", "fit", b"first", 1).unwrap();
    keep_original(&engine.db, "src-1", "import", "fit", b"second", 2).unwrap();
    keep_original(&engine.db, "src-2", "import", "fit", b"other", 2).unwrap();

    assert_eq!(rows(&engine), 2);
    assert_eq!(
        original_of(&engine.db, "src-1").unwrap(),
        Some(b"second".to_vec())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_file_is_kept_and_read_back_empty() {
    let engine = engine();
    keep_original(&engine.db, "src-1", "import", "fit", b"", 1).unwrap();
    assert_eq!(original_of(&engine.db, "src-1").unwrap(), Some(Vec::new()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_dropped_original_reads_as_none_and_dropping_none_is_fine() {
    let engine = engine();
    keep_original(&engine.db, "src-1", "import", "fit", b"bytes", 1).unwrap();
    drop_original(&engine.db, "src-1").unwrap();
    drop_original(&engine.db, "src-1").unwrap();

    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);
    assert_eq!(originals_bytes(&engine.db).unwrap(), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_body_that_no_longer_matches_its_digest_reads_as_absent() {
    let engine = engine();
    let fit = long_fit();
    keep_original(&engine.db, "src-1", "import", "fit", &fit, 1).unwrap();
    let other = super::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute("UPDATE ride_originals SET body = ?1", [other])
        .unwrap();

    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clear_empties_the_table() {
    let mut engine = engine();
    keep_original(&engine.db, "src-1", "import", "fit", b"bytes", 1).unwrap();
    engine.clear().expect("clear");
    assert_eq!(rows(&engine), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_an_activity_takes_its_original_with_it() {
    let mut engine = engine();
    keep_original(&engine.db, "src-1", "import", "fit", b"bytes", 1).unwrap();
    engine.remove_activity("src-1").ok();
    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);
}

fn ride_with_ftp(mut ride: crate::fit_synthetic::Activity) -> Vec<u8> {
    ride.thresholds = Some(crate::fit_synthetic::Thresholds {
        ftp: Some(250),
        ..Default::default()
    });
    ride.to_fit()
}

/// Scenario: a ride keeps a file with a threshold message, then a fuller file
/// arrives that carries positions but no threshold message.
///
/// Expected behaviour: the fuller file is the original and the first file is
/// still held byte for byte, because replacing it would lose the thresholds.
#[test]
fn a_fuller_file_that_lacks_a_field_of_the_kept_one_leaves_that_file_kept() {
    let engine = engine();
    let first = ride_with_ftp(crate::fit_synthetic::indoor_ride());
    let second = crate::fit_synthetic::outdoor_ride().to_fit();

    keep_fuller(&engine.db, "r", "import", "fit", &first, 1).unwrap();
    keep_fuller(&engine.db, "r", "garmin", "fit", &second, 2).unwrap();

    assert_eq!(original_of(&engine.db, "r").unwrap(), Some(second));
    assert_eq!(extra_originals_of(&engine.db, "r").unwrap(), vec![first]);
}

/// Scenario: the same two files arrive in the other order, and the same file
/// arrives twice.
///
/// Expected behaviour: a file the kept one already covers is not stored, and
/// bytes already held are never stored again.
#[test]
fn a_file_the_kept_one_covers_or_a_repeat_stores_nothing_more() {
    let engine = engine();
    let first = ride_with_ftp(crate::fit_synthetic::indoor_ride());
    let second = crate::fit_synthetic::outdoor_ride().to_fit();
    keep_fuller(&engine.db, "r", "garmin", "fit", &second, 1).unwrap();
    keep_fuller(&engine.db, "r", "import", "fit", &first, 2).unwrap();
    keep_fuller(&engine.db, "r", "import", "fit", &first, 3).unwrap();
    keep_fuller(&engine.db, "r", "garmin", "fit", &second, 4).unwrap();

    assert_eq!(original_of(&engine.db, "r").unwrap(), Some(second.clone()));
    assert_eq!(extra_originals_of(&engine.db, "r").unwrap(), vec![first]);
    assert_eq!(rows(&engine), 1);
}

/// Scenario: a fuller file carries everything the kept one did.
///
/// Expected behaviour: it replaces the kept file and one original is stored.
#[test]
fn a_fuller_file_that_covers_the_kept_one_replaces_it() {
    let engine = engine();
    let first = ride_with_ftp(crate::fit_synthetic::indoor_ride());
    let second = ride_with_ftp(crate::fit_synthetic::outdoor_ride());

    keep_fuller(&engine.db, "r", "import", "fit", &first, 1).unwrap();
    keep_fuller(&engine.db, "r", "garmin", "fit", &second, 2).unwrap();

    assert_eq!(original_of(&engine.db, "r").unwrap(), Some(second));
    assert!(extra_originals_of(&engine.db, "r").unwrap().is_empty());
}

/// Expected behaviour: dropping a ride's original takes its held extras too.
#[test]
fn dropping_an_original_drops_its_extras() {
    let engine = engine();
    keep_fuller(
        &engine.db,
        "r",
        "import",
        "fit",
        &ride_with_ftp(crate::fit_synthetic::indoor_ride()),
        1,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        "import",
        "fit",
        &crate::fit_synthetic::outdoor_ride().to_fit(),
        2,
    )
    .unwrap();
    drop_original(&engine.db, "r").unwrap();
    assert!(extra_originals_of(&engine.db, "r").unwrap().is_empty());
}

fn damage(engine: &PersistentEngine, key: &str) {
    let other = super::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = ?2",
            rusqlite::params![other, key],
        )
        .unwrap();
}

/// Scenario: a ride's kept original fails its digest and nothing restores it.
///
/// Expected behaviour: settling marks the ride as having lost its original, a
/// second settle keeps the time it was first found, the damaged row is kept
/// rather than dropped, and an intact or absent original is never marked.
#[test]
fn a_damaged_original_is_marked_lost_from_the_first_read_that_finds_it() {
    let engine = engine();
    let fit = long_fit();
    keep_original(&engine.db, "lost", "import", "fit", &fit, 1).unwrap();
    keep_original(&engine.db, "whole", "import", "fit", &fit, 1).unwrap();
    damage(&engine, "lost");

    assert_eq!(
        settle_original(&engine.db, "lost", 10).unwrap(),
        OriginalState::Lost { since: 10 }
    );
    assert_eq!(
        settle_original(&engine.db, "lost", 20).unwrap(),
        OriginalState::Lost { since: 10 }
    );
    assert_eq!(original_lost_since(&engine.db, "lost").unwrap(), Some(10));
    assert_eq!(rows(&engine), 2, "the damaged row is kept");

    assert_eq!(
        settle_original(&engine.db, "whole", 10).unwrap(),
        OriginalState::Intact
    );
    assert_eq!(
        settle_original(&engine.db, "never-kept", 10).unwrap(),
        OriginalState::Absent
    );
    assert_eq!(original_lost_since(&engine.db, "whole").unwrap(), None);
    assert_eq!(
        lost_originals(&engine.db).unwrap(),
        vec![("lost".to_string(), 10)]
    );
}

/// Scenario: a ride marked as having lost its original gets the file back,
/// either kept again from a source or restored in place.
///
/// Expected behaviour: keeping the file clears the mark at once, and a body
/// put back by any other writer clears it on the next settle, which looks at
/// every marked ride and not only the ones a read just found.
#[test]
fn a_restored_original_clears_the_lost_mark() {
    let engine = engine();
    let fit = long_fit();
    keep_original(&engine.db, "kept-again", "import", "fit", &fit, 1).unwrap();
    keep_original(&engine.db, "put-back", "import", "fit", &fit, 1).unwrap();
    let whole_body: Vec<u8> = engine
        .db
        .query_row(
            "SELECT body FROM ride_originals WHERE activity_id = 'put-back'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    damage(&engine, "kept-again");
    damage(&engine, "put-back");
    assert_eq!(
        settle_lost_originals(&engine.db, &["kept-again", "put-back"], 10).unwrap(),
        vec!["kept-again".to_string(), "put-back".to_string()]
    );

    keep_original(&engine.db, "kept-again", "garmin", "fit", &fit, 30).unwrap();
    assert_eq!(original_lost_since(&engine.db, "kept-again").unwrap(), None);

    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'put-back'",
            [whole_body],
        )
        .unwrap();
    assert_eq!(
        original_lost_since(&engine.db, "put-back").unwrap(),
        Some(10)
    );
    assert!(
        settle_lost_originals(&engine.db, &[], 40)
            .unwrap()
            .is_empty()
    );
    assert_eq!(original_lost_since(&engine.db, "put-back").unwrap(), None);
    assert!(lost_originals(&engine.db).unwrap().is_empty());
}
