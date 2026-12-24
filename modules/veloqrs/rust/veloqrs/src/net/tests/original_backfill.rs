//! Scenario: activities linked to intervals.icu are synced and the original
//! file of each is asked for. A mock server serves a FIT body for one, 404 for
//! another and fails a third.
//!
//! Expected behaviour: the served file is kept byte for byte with its digest,
//! the 404 is recorded as having no file and not asked again, and the failure
//! stays owed.

use super::*;
use crate::net::stream_backfill::series_permission;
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
            crate::persistence::SourceKind::Intervals,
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
    assert_eq!(stored.source, ORIGINAL_SOURCE.as_str());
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
fn the_originals_pass_starts_at_any_size_and_only_the_stop_holds_it() {
    let may = |owed: usize, held: bool, running: bool| {
        should_autostart(owed, series_permission(held), running)
    };
    assert!(may(10_000, false, false));
    assert!(!may(0, false, false));
    assert!(!may(5, false, true));
    assert!(!may(1, true, false));
    assert!(!may(10_000, true, false));
}

#[test]
fn a_batch_refused_by_the_governor_names_when_it_may_resume() {
    let now = chrono::Utc::now();
    let early = now + chrono::Duration::hours(2);
    let late = now + chrono::Duration::hours(5);
    let results = vec![
        ("a".to_string(), Fetched::NoFile),
        (
            "b".to_string(),
            Fetched::Failed(NetError::Deferred { until: early }),
        ),
        (
            "c".to_string(),
            Fetched::Failed(NetError::Deferred { until: late }),
        ),
    ];
    let refusal = refusal_in(&results).expect("a deferral is a refusal");
    assert_eq!(refusal.deferred_until, Some(late));
    assert!(!refusal.rate_limited);

    let limited = vec![("a".to_string(), Fetched::Failed(NetError::RateLimited))];
    let refusal = refusal_in(&limited).unwrap();
    assert_eq!(refusal.deferred_until, None);
    assert!(refusal.rate_limited);

    assert!(refusal_in(&[("a".to_string(), Fetched::NoFile)]).is_none());
}

#[test]
fn a_spent_tenth_starts_no_pass_but_still_settles_what_needs_no_request() {
    let later = Some(chrono::Utc::now() + chrono::Duration::hours(3));
    assert_eq!(start_of(true, false, later), Start::No);
    assert_eq!(start_of(true, true, later), Start::SettleOnly);
    assert_eq!(start_of(false, true, later), Start::SettleOnly);
    assert_eq!(start_of(true, false, None), Start::Pass);
    assert_eq!(start_of(false, true, None), Start::Pass);
    assert_eq!(start_of(false, false, None), Start::No);
}

#[test]
fn the_climb_files_are_asked_for_at_any_size_but_never_past_the_stop() {
    assert!(climbs_may_start(3, SeriesPermission::Granted));
    assert!(climbs_may_start(10_000, SeriesPermission::Granted));
    assert!(!climbs_may_start(3, SeriesPermission::Held));
    assert!(!climbs_may_start(0, SeriesPermission::Granted));
}

#[test]
fn a_pause_holds_the_pass_until_the_athlete_lifts_it_and_the_series_stop_is_separate() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(!originals_paused(&engine.db).unwrap());
    assert_eq!(
        effective_permission(&engine.db).unwrap(),
        SeriesPermission::Granted
    );

    engine.set_setting(ORIGINALS_HOLD_KEY, "held").unwrap();
    assert!(originals_paused(&engine.db).unwrap());
    assert_eq!(
        effective_permission(&engine.db).unwrap(),
        SeriesPermission::Held
    );
    assert!(!should_autostart(
        5,
        effective_permission(&engine.db).unwrap(),
        false
    ));
    assert!(
        !crate::net::stream_backfill::autostart_held(&engine.db).unwrap(),
        "pausing the originals does not stop the series download"
    );

    engine.delete_setting(ORIGINALS_HOLD_KEY).unwrap();
    assert_eq!(
        effective_permission(&engine.db).unwrap(),
        SeriesPermission::Granted
    );
}

/// Scenario: the originals' tenth of the day is spent while files are owed,
/// and an earlier wake has already fired so none is pending.
///
/// Expected behaviour: an automatic start leaves a wake at the daily reset, so
/// the download restarts without waiting for the next sync or launch.
#[test]
fn a_spent_tenth_with_files_owed_asks_for_a_wake_at_the_reset() {
    use crate::net::governor::{GOVERNOR, Intent};
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("originals_wake.db");
    let _live = GOVERNOR.live_budget();
    crate::persistence::with_persistent_engine(|engine| add(engine, "a1", "i1", 1_000)).unwrap();
    let now = chrono::Utc::now();
    for _ in 0..200 {
        let _ = GOVERNOR.admit(Intent::OriginalFile, now);
    }
    let reset = crate::net::resume::original_files_hold()
        .expect("the tenth is spent")
        .until;
    crate::net::resume::clear_pending_wake();

    assert!(!autostart_original_backfill());
    assert_eq!(crate::net::resume::pending_wake(), Some(reset));
}
