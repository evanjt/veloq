//! Scenario: activities linked to intervals.icu are synced and the original
//! file of each is asked for. A mock server serves a FIT body for one, 404 for
//! another and fails a third.
//!
//! Expected behaviour: the served file is kept byte for byte with its digest,
//! the 404 is recorded as having no file and not asked again, and the failure
//! stays owed.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::originals::{original_of, stored_original_of};
use httpmock::prelude::*;

fn fit_body() -> Vec<u8> {
    let mut b = vec![14u8, 0x10, 0, 0, 0, 0, 0, 0];
    b.extend_from_slice(b".FIT");
    b.extend((0..600u32).map(|i| (i % 253) as u8));
    b
}

fn add(engine: &PersistentEngine, id: &str, upstream: &str, date: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?2)",
            rusqlite::params![id, date],
        )
        .unwrap();
    if !upstream.is_empty() {
        crate::persistence::ride_sources::record(
            &engine.db,
            id,
            crate::persistence::ride_sources::INTERVALS,
            "",
            upstream,
            date,
        )
        .unwrap();
    }
}

fn transport(base: String) -> crate::net::transport::Transport {
    let gov = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    crate::net::transport::Transport::with_governor(
        base,
        crate::net::governor::AuthMethod::ApiKey("k"),
        gov,
    )
    .unwrap()
}

fn pass(server: &MockServer, engine: &PersistentEngine) -> Applied {
    let session = crate::net::live_source(transport(server.base_url()), String::new());
    let queue = originals_owed(&engine.db).unwrap();
    let results = crate::runtime::block_on(fetch_batch(&session, &queue));
    apply_batch(&engine.db, &results, 7).unwrap()
}

#[test]
fn a_served_file_is_kept_exactly_and_an_absent_one_is_not_asked_again() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i1", "i1", 300);
    add(&engine, "i2", "i2", 200);
    add(&engine, "i3", "i3", 100);
    let server = MockServer::start();
    let fit = fit_body();
    let sent = fit.clone();
    let served = server.mock(|when, then| {
        when.method(GET).path("/activity/i1/file");
        then.status(200).body(sent);
    });
    let missing = server.mock(|when, then| {
        when.method(GET).path("/activity/i2/file");
        then.status(404);
    });
    let mut failing = server.mock(|when, then| {
        when.method(GET).path("/activity/i3/file");
        then.status(500);
    });

    let first = pass(&server, &engine);

    assert_eq!(first, Applied { kept: 1, absent: 1 });
    assert_eq!(original_of(&engine.db, "i1").unwrap(), Some(fit.clone()));
    let stored = stored_original_of(&engine.db, "i1").unwrap().unwrap();
    assert_eq!(stored.source, ORIGINAL_SOURCE);
    assert_eq!(stored.format, "fit");
    assert_eq!(stored.raw_len as usize, fit.len());
    let digest: Vec<u8> = engine
        .db
        .query_row(
            "SELECT sha256 FROM ride_originals WHERE activity_id = 'i1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(digest, crate::remote::digest::sha256(&[&fit]).to_vec());
    let owed: Vec<String> = originals_owed(&engine.db)
        .unwrap()
        .into_iter()
        .map(|o| o.activity_id)
        .collect();
    assert_eq!(owed, vec!["i3".to_string()], "the failure is still owed");

    failing.delete();
    let again = server.mock(|when, then| {
        when.method(GET).path("/activity/i3/file");
        then.status(200).body(vec![1u8, 2, 3]);
    });
    let second = pass(&server, &engine);

    assert_eq!(second, Applied { kept: 1, absent: 0 });
    served.assert_calls(1);
    missing.assert_calls(1);
    again.assert_calls(1);
    assert!(originals_owed(&engine.db).unwrap().is_empty());
}

#[test]
fn an_activity_with_an_original_or_no_upstream_link_is_not_owed() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "kept", "u1", 3);
    add(&engine, "demo-1", "u2", 2);
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date)
             VALUES ('local-1', 'Ride', 0, 0, 0, 0, 1, 1)",
            [],
        )
        .unwrap();
    keep_original(&engine.db, "kept", "garmin", "fit", &fit_body(), 1).unwrap();
    assert!(originals_owed(&engine.db).unwrap().is_empty());
}

#[test]
fn a_file_is_labelled_by_its_own_bytes() {
    assert_eq!(format_of(&fit_body()), "fit");
    assert_eq!(
        format_of(b"<?xml version=\"1.0\"?><gpx version=\"1.1\"></gpx>"),
        "gpx"
    );
    assert_eq!(
        format_of(b"<?xml version=\"1.0\"?><TrainingCenterDatabase></TrainingCenterDatabase>"),
        "tcx"
    );
    assert_eq!(format_of(&[1, 2, 3]), "bin");
}

#[test]
fn a_library_past_the_threshold_waits_for_the_athletes_yes() {
    assert!(should_autostart(ORIGINAL_CONSENT_THRESHOLD, false, false));
    assert!(!should_autostart(
        ORIGINAL_CONSENT_THRESHOLD + 1,
        false,
        false
    ));
    assert!(should_autostart(
        ORIGINAL_CONSENT_THRESHOLD + 1,
        true,
        false
    ));
    assert!(!should_autostart(0, true, false));
    assert!(!should_autostart(5, true, true));
}
