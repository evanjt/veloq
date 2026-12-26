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
use crate::persistence::originals::{
    OwedGarminOriginal, garmin_originals_owed, original_of, stored_original_of,
};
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

/// Connect intervals.icu under `account`, as signing in to it does. Replacing
/// a connected account stamps the rides of the one before gone.
fn connect_intervals(engine: &PersistentEngine, account: &str) {
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        Some(account),
        1,
    )
    .unwrap();
}

/// Note that intervals.icu holds the ride `id` under `account`, with the id
/// `id` as the server names it.
fn held_under(engine: &PersistentEngine, id: &str, account: &str) {
    crate::persistence::ride_sources::record(
        &engine.db,
        id,
        crate::persistence::SourceKind::Intervals,
        account,
        id,
        300,
    )
    .unwrap();
}

/// Scenario: an activity intervals.icu holds under account A is stored, and the
/// athlete signs in as account B. The activity has no original, and its
/// corrected climb waits on a file.
///
/// Expected behaviour: B does not hold A's ride, so neither the owed queue, its
/// count nor the climb queue asks B for A's file.
#[test]
fn a_ride_held_under_a_replaced_account_is_not_owed_to_the_new_one() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i1", "", 300);
    connect_intervals(&engine, "a1");
    held_under(&engine, "i1", "a1");
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw)
             VALUES ('i1', 300, '{\"use_elevation_correction\": true}')",
            [],
        )
        .unwrap();
    connect_intervals(&engine, "b2");

    assert!(originals_owed(&engine.db).unwrap().is_empty());
    assert_eq!(originals_owed_count(&engine.db).unwrap(), 0);
    let climbs = recorded_climbs::owed(&engine.db).unwrap();
    assert!(
        climbs.iter().all(|climb| climb.upstream_id.is_none()),
        "{climbs:?}"
    );
}

/// Scenario: the connected account A holds a ride, and the athlete has signed
/// in as B and back again to A. The ride is held live under A again.
///
/// Expected behaviour: the ride is owed a file again, and the owed count
/// reads it.
#[test]
fn a_ride_held_under_the_connected_account_is_still_owed() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i1", "", 300);
    connect_intervals(&engine, "a1");
    held_under(&engine, "i1", "a1");
    connect_intervals(&engine, "b2");
    connect_intervals(&engine, "a1");

    let owed = originals_owed(&engine.db).unwrap();

    assert_eq!(
        owed,
        vec![OwedOriginal {
            activity_id: "i1".into(),
            upstream_id: "i1".into(),
        }]
    );
    assert_eq!(originals_owed_count(&engine.db).unwrap(), 1);
}

/// Scenario: intervals.icu answered that it holds no file for a ride under
/// account A, and the athlete signs in as B and then back to A.
///
/// Expected behaviour: A's ride is held live again, so the no-file mark that
/// the earlier answer left is cleared and the file is asked for once more.
#[test]
fn a_holder_coming_back_is_asked_again_for_the_file_it_was_marked_without() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i1", "", 300);
    connect_intervals(&engine, "a1");
    held_under(&engine, "i1", "a1");
    crate::persistence::originals::mark_original_absent(&engine.db, "i1", 5).unwrap();
    assert!(originals_owed(&engine.db).unwrap().is_empty());

    connect_intervals(&engine, "b2");
    connect_intervals(&engine, "a1");

    let owed: Vec<String> = originals_owed(&engine.db)
        .unwrap()
        .into_iter()
        .map(|o| o.activity_id)
        .collect();
    assert_eq!(owed, vec!["i1".to_string()]);
}

/// Scenario: Garmin holds a ride that intervals.icu held under account A, and
/// the athlete has since replaced A with B.
///
/// Expected behaviour: intervals.icu cannot be asked for the ride under B, so
/// the Garmin queue lists it and it is asked of Garmin.
#[test]
fn a_ride_held_only_under_a_departed_account_is_owed_to_garmin() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "g1", "", 300);
    connect_intervals(&engine, "a1");
    held_under(&engine, "g1", "a1");
    connect_intervals(&engine, "b2");
    crate::persistence::ride_sources::record(
        &engine.db,
        "g1",
        crate::persistence::SourceKind::Garmin,
        "",
        "4242",
        300,
    )
    .unwrap();

    assert_eq!(
        garmin_originals_owed(&engine.db).unwrap(),
        vec![OwedGarminOriginal {
            activity_id: "g1".into(),
            garmin_id: 4242,
        }]
    );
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
    connect_intervals(&engine, "a1");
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

    assert_eq!(
        first,
        Applied {
            kept: 1,
            absent: 1,
            ..Default::default()
        }
    );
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

    assert_eq!(
        second,
        Applied {
            kept: 1,
            absent: 0,
            ..Default::default()
        }
    );
    served.assert_calls(1);
    missing.assert_calls(1);
    again.assert_calls(1);
    assert!(originals_owed(&engine.db).unwrap().is_empty());
}

fn owed_ids(engine: &PersistentEngine) -> Vec<String> {
    originals_owed(&engine.db)
        .unwrap()
        .into_iter()
        .map(|o| o.activity_id)
        .collect()
}

fn census_at(engine: &mut PersistentEngine, id: &str, version: &str) {
    engine
        .record_activity_census(
            "a1",
            &[crate::net::types::ActivityCensusEntry {
                id: id.into(),
                start_date_local: Some("2025-01-15T12:00:00".into()),
                created: None,
                icu_sync_date: Some(version.into()),
                has_latlng: false,
                has_series: false,
            }],
        )
        .unwrap();
}

/// Scenario: intervals.icu refuses the newer activity's file with a 403 and
/// serves the older one's.
///
/// Expected behaviour: the refusal leaves the queue, so the next pass spends no
/// request on it and the older file is not held behind it. Try again asks for
/// the refused one afresh.
#[test]
fn a_refused_file_leaves_the_queue_until_the_athlete_asks_again() {
    let engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    add(&engine, "newer", "newer", 300);
    add(&engine, "older", "older", 200);
    let server = MockServer::start();
    let refused = server.mock(|when, then| {
        when.method(GET).path("/activity/newer/file");
        then.status(403);
    });
    let served = server.mock(|when, then| {
        when.method(GET).path("/activity/older/file");
        then.status(200).body(fit_body());
    });

    pass(&server, &engine);

    assert!(owed_ids(&engine).is_empty(), "the refusal is not owed");
    assert_eq!(originals_owed_count(&engine.db).unwrap(), 0);
    pass(&server, &engine);
    refused.assert_calls(1);
    served.assert_calls(1);

    engine.release_withheld_downloads().unwrap();

    assert_eq!(owed_ids(&engine), vec!["newer".to_string()]);
}

/// Scenario: one activity's file is refused, or answered with an error about
/// that activity, over a number of passes, and then intervals.icu names the
/// activity at a new version.
///
/// Expected behaviour: a refusal leaves the queue at once, an error about the
/// activity after three asks, and a new version puts either back.
#[test]
fn an_answer_about_one_file_leaves_the_queue_until_its_version_moves() {
    for (status, passes, owed) in [(403, 1, false), (400, 2, true), (400, 3, false)] {
        let mut engine = PersistentEngine::in_memory().unwrap();
        connect_intervals(&engine, "a1");
        add(&engine, "r1", "r1", 300);
        census_at(&mut engine, "r1", "v1");
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/r1/file");
            then.status(status);
        });

        for _ in 0..passes {
            pass(&server, &engine);
        }
        assert_eq!(
            owed_ids(&engine) == vec!["r1".to_string()],
            owed,
            "{status} after {passes} passes"
        );

        census_at(&mut engine, "r1", "v2");
        assert_eq!(
            owed_ids(&engine),
            vec!["r1".to_string()],
            "{status} after {passes} passes, at a new version"
        );
    }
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
    crate::persistence::with_persistent_engine(|engine| {
        connect_intervals(engine, "a1");
        add(engine, "a1", "i1", 1_000);
    })
    .unwrap();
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

/// Scenario: a pass is stopped by the governor deferring its requests, the
/// originals' tenth of the day being spent, and no 429 was among the refusals.
///
/// Expected behaviour: the run says the install's own day share is spent. A
/// 429 in the same stop is the server's wait.
#[test]
fn a_pass_stopped_by_a_deferral_records_the_day_share_spent() {
    use crate::net::governor::{GOVERNOR, Intent};
    use crate::persistence::job_runs::FfiRunEnd;
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("originals_day_share_end.db");
    let _live = GOVERNOR.live_budget();
    let now = chrono::Utc::now();
    for _ in 0..200 {
        let _ = GOVERNOR.admit(Intent::OriginalFile, now);
    }
    let until = crate::net::resume::original_files_hold()
        .expect("the tenth is spent")
        .until;
    let deferred = Refusal {
        deferred_until: Some(until),
        rate_limited: false,
    };
    assert_eq!(Stopped::Refused(deferred).end().1, FfiRunEnd::DayShareSpent);
    let limited = Refusal {
        rate_limited: true,
        ..deferred
    };
    assert_eq!(Stopped::Refused(limited).end().1, FfiRunEnd::ServerWait);
}

/// Signs a second athlete in on the first request the governor paces. That is
/// the first request of the first batch, so the sign-in changes while the pass
/// is still on its first batch.
struct SignedInElsewhere(std::sync::atomic::AtomicBool);

impl crate::net::governor::Policy for SignedInElsewhere {
    fn pace(&self, _lane: crate::net::governor::Lane) -> std::time::Duration {
        if !self.0.swap(true, std::sync::atomic::Ordering::SeqCst) {
            crate::net::sync::set_credentials_from_native("api_key", "test-secret", "2")
                .expect("api_key is a known method");
        }
        std::time::Duration::ZERO
    }
}

/// Scenario: the athlete who started an originals pass signs out, or another
/// athlete signs in, while the pass is between batches.
///
/// Expected behaviour: the pass reads the held sign-in before each batch. The
/// first batch goes out and is stored, the second is not asked for at all, and
/// the pass ends as signed out.
#[test]
fn a_sign_in_change_mid_pass_stops_it_before_the_next_batch() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("originals_signed_out.db");
    crate::net::connectivity::reset();
    let _creds = crate::net::sync::test_credentials();
    let install = crate::persistence::engine_install();
    let ids: Vec<String> = (0..2 * BATCH).map(|i| format!("ride-{i}")).collect();
    crate::persistence::with_persistent_engine(|engine| {
        connect_intervals(engine, "1");
        for id in &ids {
            add(engine, id, id, 100);
        }
    })
    .unwrap();

    let server = MockServer::start();
    let first: Vec<_> = ids[..BATCH]
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.method(GET).path(format!("/activity/{id}/file"));
                then.status(404);
            })
        })
        .collect();
    let second: Vec<_> = ids[BATCH..]
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.method(GET).path(format!("/activity/{id}/file"));
                then.status(200).body(fit_body());
            })
        })
        .collect();

    let queue: Vec<OwedOriginal> = ids
        .iter()
        .map(|id| OwedOriginal {
            activity_id: id.clone(),
            upstream_id: id.clone(),
        })
        .collect();
    let gov = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(SignedInElsewhere(std::sync::atomic::AtomicBool::new(false))),
    ));
    let transport = crate::net::transport::Transport::with_governor(
        server.base_url(),
        crate::net::governor::AuthMethod::ApiKey("k"),
        gov,
    )
    .unwrap();
    let session = crate::net::live_source(transport, "1".to_string());

    let (applied, stopped) = crate::runtime::block_on(drain(&session, install, &queue));

    assert_eq!(
        applied,
        Applied {
            kept: 0,
            absent: BATCH as u32,
            ..Default::default()
        }
    );
    assert!(
        matches!(stopped, Some(Stopped::SignedOut)),
        "the pass should end as signed out, not {stopped:?}"
    );
    for mock in &first {
        mock.assert_calls(1);
    }
    for mock in &second {
        mock.assert_calls(0);
    }
}
