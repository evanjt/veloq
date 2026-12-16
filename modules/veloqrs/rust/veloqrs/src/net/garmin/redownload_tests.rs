//! Scenario: a Garmin ride's kept original no longer matches its digest.
//!
//! Expected behaviour: the file is downloaded again and read back byte for
//! byte; a source that refuses, serves a non-FIT file or is not Garmin leaves
//! the ride as it was.

use super::{OriginalSource, Redownloaded, redownload_original};
use crate::persistence::PersistentEngine;
use crate::persistence::originals::{keep_original, original_of};

struct Serves(Result<Option<Vec<u8>>, String>);

impl OriginalSource for Serves {
    fn original(&self, _garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        self.0.clone()
    }
}

/// Note that the ride `key` holds the Garmin activity `garmin_id`, as the pull
/// notes it when it stores the original.
fn held_by_garmin(engine: &PersistentEngine, key: &str, garmin_id: &str) {
    crate::persistence::ride_sources::record(
        &engine.db,
        key,
        crate::persistence::SourceKind::Garmin,
        "",
        garmin_id,
        1,
    )
    .unwrap();
}

fn damaged(key: &str, fit: &[u8]) -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    keep_original(
        &engine.db,
        key,
        crate::persistence::SourceKind::Garmin,
        "fit",
        fit,
        1,
    )
    .unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = x'0102030405' WHERE activity_id = ?1",
            [key],
        )
        .unwrap();
    assert_eq!(original_of(&engine.db, key).unwrap(), None);
    engine
}

#[test]
fn a_damaged_garmin_original_is_downloaded_again() {
    let fit = crate::fit::recorded_ride_fit();
    let key = "src-garmin-4242";
    let engine = damaged(key, &fit);
    held_by_garmin(&engine, key, "4242");

    let outcome = redownload_original(&engine.db, key, &Serves(Ok(Some(fit.clone()))), 9).unwrap();

    assert_eq!(outcome, Redownloaded::Downloaded);
    assert_eq!(original_of(&engine.db, key).unwrap(), Some(fit));
}

#[test]
fn a_refused_download_leaves_the_ride_unchanged_and_says_so() {
    let fit = crate::fit::recorded_ride_fit();
    let key = "src-garmin-4242";
    let engine = damaged(key, &fit);
    held_by_garmin(&engine, key, "4242");

    let refused = redownload_original(&engine.db, key, &Serves(Err("offline".into())), 9).unwrap();
    let none = redownload_original(&engine.db, key, &Serves(Ok(None)), 9).unwrap();
    let junk =
        redownload_original(&engine.db, key, &Serves(Ok(Some(b"not a fit".to_vec()))), 9).unwrap();

    assert!(matches!(refused, Redownloaded::Refused(_)));
    assert!(matches!(none, Redownloaded::Refused(_)));
    assert!(matches!(junk, Redownloaded::Refused(_)));
    assert_eq!(original_of(&engine.db, key).unwrap(), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_from_a_source_that_serves_no_original_is_not_asked() {
    let fit = crate::fit::recorded_ride_fit();
    let key = "src-file-abc";
    let engine = damaged(key, &fit);

    let outcome = redownload_original(&engine.db, key, &Serves(Ok(Some(fit))), 9).unwrap();

    assert_eq!(outcome, Redownloaded::NotServed);
    assert_eq!(original_of(&engine.db, key).unwrap(), None);
}

#[test]
fn an_intact_original_is_not_downloaded() {
    let fit = crate::fit::recorded_ride_fit();
    let engine = PersistentEngine::in_memory().expect("engine");
    keep_original(
        &engine.db,
        "src-garmin-7",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    let other = Serves(Ok(Some(b"x".to_vec())));

    let outcome = redownload_original(&engine.db, "src-garmin-7", &other, 9).unwrap();

    assert_eq!(outcome, Redownloaded::Intact);
    assert_eq!(original_of(&engine.db, "src-garmin-7").unwrap(), Some(fit));
}

#[test]
fn a_linked_ride_names_its_garmin_activity_through_its_source_row() {
    let fit = crate::fit::recorded_ride_fit();
    let engine = damaged("i123", &fit);
    crate::persistence::ride_sources::record(
        &engine.db,
        "i123",
        crate::persistence::SourceKind::Garmin,
        "",
        "4242",
        1,
    )
    .unwrap();

    let outcome =
        redownload_original(&engine.db, "i123", &Serves(Ok(Some(fit.clone()))), 9).unwrap();

    assert_eq!(outcome, Redownloaded::Downloaded);
    assert_eq!(original_of(&engine.db, "i123").unwrap(), Some(fit));
}
