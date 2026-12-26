use crate::poison::Recover;
/// Expected behaviour: the switch that lifts the backfill's day cap is
/// refused on an OAuth credential, written on a key, and cleared by an
/// OAuth sign-in and by a sign-out. Driven through the doors the app
/// calls, with the stored switch read back on a key sign-in, since the
/// budget reports it only while a key is held.
#[test]
fn the_backfill_cap_switch_follows_the_sign_in() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("backfill_cap_switch.db");
    let _base = test_base_url("http://127.0.0.1:9".to_string());
    let _live = governor::GOVERNOR.live_budget();
    let manager = SyncManager::new();
    let lifted = || {
        governor::GOVERNOR
            .budget_snapshot(governor::GOVERNOR.now())
            .is_some_and(|s| s.backfill_cap_lifted)
    };

    give_credentials("oauth", "t".into(), "i1".into()).unwrap();
    assert!(manager.set_backfill_cap_lifted(true).is_err());
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(!lifted(), "a refused switch writes nothing");

    manager.set_backfill_cap_lifted(true).unwrap();
    assert!(lifted());

    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(lifted(), "a key signing in again keeps it");

    give_credentials("oauth", "t".into(), "i1".into()).unwrap();
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(!lifted(), "an OAuth sign-in clears it");

    manager.set_backfill_cap_lifted(true).unwrap();
    assert!(lifted());
    manager.clear_credentials();
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(!lifted(), "a sign-out clears it");

    manager.set_backfill_cap_lifted(true).unwrap();
    manager.set_backfill_cap_lifted(false).unwrap();
    assert!(!lifted(), "putting it back needs no key check");
    manager.clear_credentials();
}

use super::*;
use crate::net::governor::{Governor, NoopPolicy};
use httpmock::prelude::*;
use serde_json::json;

fn transport_to(base: String) -> Transport {
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).unwrap()
}

/// Scenario: the athlete signs out part way through a time-stream pass
/// over a long list. The transport in the job's hand was built before the
/// spawn, so it still carries the token they signed out of.
///
/// Expected behaviour: the walk stops at the next activity rather than
/// fetching the rest of the list on a revoked credential.
mod time_stream_walk {
    use super::*;
    use std::cell::RefCell;

    fn ids(n: usize) -> Vec<String> {
        (0..n).map(|i| format!("a{i}")).collect()
    }

    #[test]
    fn a_refusal_keeps_what_its_chunk_already_brought_back() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(3),
            || true,
            |activity_id| async move {
                if activity_id == "a1" {
                    Err(NetError::RateLimited)
                } else {
                    Ok(vec![1u32])
                }
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        assert_eq!(
            stored.into_inner(),
            vec!["a0".to_string(), "a2".to_string()]
        );
        assert!(matches!(outcome, Err(NetError::RateLimited)), "{outcome:?}");
    }

    /// Scenario: upstream holds no time stream for an activity and answers
    /// 404, 410 or 422 for it, the same as it does for an interval body.
    ///
    /// Expected behaviour: the answer is stored for that activity as an empty
    /// list, so the row closes the gap and nothing is returned as a failure.
    #[test]
    fn an_absent_stream_is_stored_as_the_empty_answer() {
        for status in [404u16, 410, 422] {
            let activity_id = format!("gone{status}");
            let stored = RefCell::new(Vec::new());
            let outcome = crate::runtime::block_on(drain_time_streams_with(
                vec![activity_id.clone()],
                || true,
                |_| async move {
                    Err::<Vec<u32>, NetError>(NetError::Http {
                        status,
                        body: String::new(),
                    })
                },
                |activity_id, times| {
                    stored.borrow_mut().push((activity_id, times));
                    async { Ok(()) }
                },
            ));

            assert!(outcome.is_ok(), "{status}: {outcome:?}");
            assert_eq!(
                stored.into_inner(),
                vec![(activity_id, Vec::<u32>::new())],
                "{status}"
            );
        }
    }

    /// Scenario: the server fails for an activity with a 500 rather than
    /// saying it has no stream.
    ///
    /// Expected behaviour: nothing is stored for it, so it stays owed, and the
    /// failure is returned so the key backs off.
    #[test]
    fn a_server_failure_is_not_stored_as_the_empty_answer() {
        let stored = RefCell::new(Vec::new());
        let outcome = crate::runtime::block_on(drain_time_streams_with(
            ids(1),
            || true,
            |_| async {
                Err::<Vec<u32>, NetError>(NetError::Http {
                    status: 500,
                    body: String::new(),
                })
            },
            |activity_id, _times| {
                stored.borrow_mut().push(activity_id);
                async { Ok(()) }
            },
        ));

        assert!(stored.into_inner().is_empty());
        assert!(
            matches!(outcome, Err(NetError::Http { status: 500, .. })),
            "{outcome:?}"
        );
    }
}

fn signed_in_service() -> SyncService {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    svc
}

#[test]
fn a_start_with_no_credential_records_no_sync_error() {
    let svc = SyncService::new();
    assert_eq!(svc.try_start().err(), Some(FfiStartOutcome::NotConfigured));
    let s = svc.snapshot();
    assert_eq!(s.state, SyncState::Idle);
    assert_eq!(s.last_error, None);
    assert_eq!(s.last_error_reason, None);
}

/// Scenario: a session with no intervals.icu credential is not offered the
/// account search, because the search is answered by the intervals.icu
/// session alone.
#[test]
fn the_account_search_is_offered_only_under_an_intervals_credential() {
    let svc = SyncService::new();
    assert!(!svc.remote_search_offered());
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.remote_search_offered());
}

/// Every request the mock server answered, in the order it answered them,
/// for the tests that care where a step sits rather than what it wrote.
///
/// A static rather than a captured handle: `httpmock`'s custom matcher is
/// a bare `fn` pointer, so it closes over nothing. Every test that reads
/// it holds `serial_global_state`, which is what keeps two of them out of
/// each other's log.
static REQUEST_ORDER: Mutex<Vec<(String, Option<FfiSyncStep>)>> = Mutex::new(Vec::new());

/// The step beside the name is read from the process-wide service, which
/// is the only one a bare `fn` matcher can reach. A test driving a local
/// service records `None` there and reads the names alone.
fn note_request(step: &str) {
    REQUEST_ORDER
        .lock_recover()
        .push((step.to_string(), SYNC_SERVICE.snapshot().step));
}

fn taken_requests() -> Vec<(String, Option<FfiSyncStep>)> {
    std::mem::take(&mut *REQUEST_ORDER.lock_recover())
}

fn taken_request_order() -> Vec<String> {
    taken_requests().into_iter().map(|(name, _)| name).collect()
}

/// Note an activities request under the window it asked for, since the
/// census and both window pulls share the one path.
fn note_activities(req: &HttpMockRequest) -> bool {
    let oldest = req
        .query_params()
        .into_iter()
        .find(|(k, _)| k == "oldest")
        .map(|(_, v)| v)
        .unwrap_or_default();
    // The census spans all history and the windows never do, so the
    // sentinel date is what tells the two apart.
    let limit = req
        .query_params()
        .into_iter()
        .find(|(k, _)| k == "limit")
        .map(|(_, v)| v)
        .unwrap_or_default();
    if oldest == "2000-01-01" {
        note_request("census");
    } else if limit.is_empty() {
        note_request(&format!("activities {oldest}"));
    } else {
        note_request(&format!("activities {oldest} limit {limit}"));
    }
    true
}

fn note_athlete(_: &HttpMockRequest) -> bool {
    note_request("athlete");
    true
}

fn note_wellness(_: &HttpMockRequest) -> bool {
    note_request("wellness");
    true
}

/// The profile slice again, with every endpoint noting itself as it is
/// answered. `matches` runs after the path matcher, so a mock only ever
/// notes a request that was going to it.
fn mock_ordered_profile_slice(server: &MockServer) {
    mock_ordered_profile_slice_with_activities(server, json!([]));
}

fn mock_ordered_profile_slice_with_activities(server: &MockServer, activities: serde_json::Value) {
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1").is_true(note_athlete);
        then.status(200)
            .json_body(json!({"id": "i1", "name": "x", "sportSettings": []}));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/wellness")
            .is_true(note_wellness);
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .is_true(note_activities);
        then.status(200).json_body(activities);
    });
    // The bulk body endpoint answers ids it does not know with an empty
    // list, never a 404.
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/athlete/i1/activities/.+")
            .query_param("intervals", "true");
        then.status(200).json_body(json!([]));
    });
}

/// The census and the two refetch windows of `upgraded_library`, ahead of
/// the profile slice. The census agrees with what is stored, so any window
/// asked for is the refetch.
fn mock_field_refetch(server: &MockServer, recent: &str, old: &str, old_fails: bool) {
    let census: Vec<_> = [("recent", recent), ("old", old)]
        .into_iter()
        .map(|(id, day)| {
            json!({"id": id, "start_date_local": format!("{day}T08:00:00"), "icu_sync_date": "v1"})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2000-01-01");
        then.status(200).json_body(json!(census));
    });
    if old_fails {
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities")
                .query_param("oldest", old.to_string());
            then.status(500);
        });
    }
    let pages: Vec<_> = [("recent", recent), ("old", old)]
        .into_iter()
        .map(|(id, day)| {
            json!({"id": id, "type": "Ride", "name": "Refetched",
                   "start_date_local": format!("{day}T08:00:00"), "decoupling": 4.2})
        })
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .is_true(super::sync_window_tests::asks_for_decoupling);
        then.status(200).json_body(json!(pages));
    });
    mock_ordered_profile_slice(server);
}

fn run_sync(server: &MockServer) {
    SYNC_SERVICE.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(SYNC_SERVICE.try_begin());
    crate::runtime::block_on(perform_sync(
        &SYNC_SERVICE,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
    SYNC_SERVICE.clear_credentials();
}

fn stored_decoupling(id: &str) -> Option<f64> {
    crate::persistence::with_persistent_engine(|engine| {
        let body = engine.get_activity_body(id).expect("stored");
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["decoupling"].as_f64()
    })
    .unwrap()
}

fn field_stamp() -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .get_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
            .unwrap()
    })
    .unwrap()
}

/// Scenario: `decoupling` joined the list request, and an athlete upgrading
/// with a library the census agrees with owed no window, so the Fitness card
/// stayed empty for every ride they had not opened.
///
/// Expected behaviour: the launch sync refetches every stored activity,
/// records the field set, and the sync after asks for no window again.
#[test]
fn an_upgraded_library_gains_a_new_field_in_one_sync() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("fields-upgrade.db");
    let today = chrono::Local::now().date_naive();
    let recent = (today - chrono::Duration::days(3)).to_string();
    let old = (today - chrono::Duration::days(365)).to_string();
    super::sync_window_tests::upgraded_library(&recent, &old);
    let server = MockServer::start();
    mock_field_refetch(&server, &recent, &old, false);
    taken_requests();

    run_sync(&server);

    assert_eq!(stored_decoupling("recent"), Some(4.2));
    assert_eq!(stored_decoupling("old"), Some(4.2));
    assert_eq!(
        field_stamp(),
        Some(crate::net::intervals::wire::stored_activity_fields())
    );
    // The refetch did not move the census marks, so nothing reads as an
    // upstream change and nothing is owed.
    crate::persistence::with_persistent_engine(|engine| {
        assert_eq!(
            engine.owed_dates_in_window("i1", &old, &today.to_string()),
            Some(vec![])
        );
    })
    .unwrap();

    taken_requests();
    run_sync(&server);
    let windows: Vec<_> = taken_request_order()
        .into_iter()
        .filter(|name| name.starts_with("activities"))
        .collect();
    assert!(
        windows.is_empty(),
        "nothing is refetched twice: {windows:?}"
    );
}

/// Scenario: a cooldown is stored by another process, or set by a start
/// that sent nothing, and no run of this service ever ended on a refusal.
///
/// Expected behaviour: the status carries the cooldown's end, and carries
/// nothing once it has lapsed or when only a retry time already past is
/// left on the service.
#[test]
fn the_status_reads_the_cooldown_from_the_governor_not_from_a_run() {
    let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
        crate::net::governor::Budget::new(0),
        None,
        || 0.0,
    );
    let now = chrono::Utc::now();
    let svc = SyncService::new();
    assert_eq!(svc.snapshot_at(&gov, now).retry_at_ms, None);

    let refused = crate::net::governor::RateBudget {
        retry_after_secs: Some(600),
        ..Default::default()
    };
    let crate::net::governor::AfterRefusal::Cooldown { until } =
        gov.note_refusal(&refused, None, b"", false, now)
    else {
        panic!("a long Retry-After sets a cooldown");
    };
    assert_eq!(
        svc.snapshot_at(&gov, now).retry_at_ms,
        Some(until.timestamp_millis() as f64),
        "no run ended on the refusal"
    );
    assert_eq!(svc.snapshot_at(&gov, until).retry_at_ms, None, "lapsed");

    let past = now - chrono::TimeDelta::minutes(5);
    svc.inner.lock().unwrap().retry_at = Some(past);
    assert_eq!(svc.snapshot_at(&gov, until).retry_at_ms, None, "past");
    let ahead = until + chrono::TimeDelta::minutes(1);
    svc.inner.lock().unwrap().retry_at = Some(ahead);
    assert_eq!(
        svc.snapshot_at(&gov, until).retry_at_ms,
        Some(ahead.timestamp_millis() as f64),
        "the short retry still ahead"
    );
}

#[test]
fn a_sync_stops_when_another_athlete_signs_in_under_it() {
    // `perform_sync` reads the library for its curve sweep, so these
    // drive global engine state even with a local service.
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("sync_steps.db");
    let server = MockServer::start();
    let hit = server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200).json_body(json!({"id": "i1", "name": "x"}));
    });
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    let transport = transport_to(server.base_url());
    assert!(svc.try_begin());
    svc.set_credentials(AuthKind::ApiKey, "other".into(), "i2".into());

    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        false,
    ));

    hit.assert_calls(0);
    assert_eq!(svc.snapshot().state, SyncState::Idle);
}

/// Scenario: the recorded run covers the year, and a day inside it has no
/// stored row because upstream was empty for it when answered.
///
/// Expected behaviour: an unforced sync asks the fortnight, a forced one
/// asks from the first unstored day and records the run again.
#[test]
fn force_ignores_the_answered_wellness_run() {
    let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 30).unwrap();
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let stored: BTreeSet<_> = year
        .iter_days()
        .skip(1)
        .take_while(|day| *day <= today)
        .collect();
    let answered = Some(AnsweredDays {
        from: year,
        through: today,
    });

    let (quiet, _, _) = wellness_request(&stored, answered, None, None, today, false);
    assert_eq!(quiet, today - chrono::Duration::days(WELLNESS_REFRESH_DAYS));

    let (forced, _, run) = wellness_request(&stored, answered, None, None, today, true);
    assert_eq!(forced, year);
    assert_eq!(
        run,
        AnsweredDays {
            from: year,
            through: today
        }
    );

    let gap = year + chrono::Duration::days(40);
    let mut holed: BTreeSet<_> = stored.iter().copied().filter(|d| *d != gap).collect();
    holed.insert(year);
    let (forced, _, _) = wellness_request(&holed, answered, None, None, today, true);
    assert_eq!(forced, gap);
}

/// Scenario: the app was away for more than a fortnight. The last answered run
/// ends twenty days ago and rows are stored for every day up to its end, so
/// the days after it are the only ones the stored rows leave unheld.
///
/// Expected behaviour: the request reaches back to the fortnight before the day
/// intervals.icu was last asked, forced or not, because upstream still changes
/// the days in that fortnight after it answered. It does not start the day
/// after the last stored row, which would leave the last synced day's early
/// values in place.
#[test]
fn a_long_gap_reaches_back_to_the_fortnight_before_the_last_answer() {
    let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 30).unwrap();
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let last_asked = today - chrono::Duration::days(20);
    let stored: BTreeSet<_> = year
        .iter_days()
        .take_while(|day| *day <= last_asked)
        .collect();
    let answered = Some(AnsweredDays {
        from: year,
        through: last_asked,
    });
    let refetch = last_asked - chrono::Duration::days(WELLNESS_REFRESH_DAYS);

    let (quiet, newest, _) = wellness_request(&stored, answered, None, None, today, false);
    assert_eq!((quiet, newest), (refetch, today));

    let (forced, _, _) = wellness_request(&stored, answered, None, None, today, true);
    assert_eq!(forced, refetch);
}

/// Scenario: the recorded run ends more than a year back, so the fortnight
/// before its end falls before the year the window covers.
///
/// Expected behaviour: the request never reaches past the year, so the whole
/// year is asked rather than a start before it.
#[test]
fn an_answer_older_than_the_year_asks_the_whole_year() {
    let today = chrono::NaiveDate::from_ymd_opt(2026, 6, 30).unwrap();
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let stored = BTreeSet::new();
    let answered = Some(AnsweredDays {
        from: year,
        through: year + chrono::Duration::days(5),
    });

    let (quiet, _, _) = wellness_request(&stored, answered, None, None, today, false);
    assert_eq!(quiet, year);

    let (forced, _, _) = wellness_request(&stored, answered, None, None, today, true);
    assert_eq!(forced, year);
}

#[test]
fn activity_window_sync_stores_bodies_and_metrics() {
    // The window writes what it fetched, so it needs a library to write
    // into: without one the step now fails the run rather than reporting
    // a success that stored nothing.
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("window-sync.db");
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2025-01-01")
            .query_param("newest", "2025-01-31");
        then.status(200).json_body(json!([
            {"id": "a1", "type": "Ride", "name": "Loop",
             "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0}
        ]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ))
    .expect("window sync");
    mock.assert();
}

/// Scenario: the activities that moved the accepted eFTP were found in
/// TypeScript, by reading `icu_rolling_ftp_delta` off every parsed body in
/// the window on every render of the fitness plot.
///
/// Expected behaviour: the window stores the marker as it stores the
/// metrics, and an activity that only produced an estimate is not one.
#[test]
fn a_window_stores_the_activities_that_moved_the_eftp() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("eftp-markers.db");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([
            {"id": "moved", "type": "Ride", "name": "Hill repeats",
             "start_date_local": "2025-01-15T08:30:00", "distance": 28400.0,
             "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 20.0},
            {"id": "run", "type": "Run", "name": "Track repeats",
             "start_date_local": "2025-01-15T09:30:00",
             "icu_rolling_ftp": 400.0, "icu_rolling_ftp_delta": 20.0},
            {"id": "row", "type": "Rowing", "name": "Lake intervals",
             "start_date_local": "2025-01-15T10:30:00",
             "icu_rolling_ftp": 300.0, "icu_rolling_ftp_delta": 10.0},
            {"id": "steady", "type": "Ride", "name": "Commute",
             "start_date_local": "2025-01-16T08:30:00", "distance": 9000.0,
             "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 0.0},
            {"id": "silent", "type": "Ride", "name": "Recovery",
             "start_date_local": "2025-01-17T08:30:00", "distance": 9000.0},
            {"id": "half", "type": "Ride", "name": "Half a pair",
             "start_date_local": "2025-01-18T08:30:00", "icu_rolling_ftp_delta": 5.0},
            {"id": "undated", "type": "Ride", "name": "No start time",
             "icu_rolling_ftp": 367.0, "icu_rolling_ftp_delta": 9.0}
        ]));
    });

    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
        "2025-01-01",
        "2025-01-31",
        None,
        &|| false,
    ))
    .expect("window");

    crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
        |engine| engine.set_eftp_change("run", 1_736_931_400, 400.0, 20.0, "Track repeats"),
    ))
    .expect("engine")
    .expect("old marker");

    let markers = crate::runtime::block_on(crate::persistence::with_persistent_engine_blocking(
        |engine| engine.eftp_changes(),
    ))
    .unwrap_or_default();

    assert_eq!(
        markers
            .iter()
            .map(|m| m.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["moved"],
        "only a non-zero delta on a dated activity with a rolling value is a change"
    );
    assert_eq!(markers[0].eftp, 367.0);
    assert_eq!(markers[0].delta, 20.0);
    assert_eq!(markers[0].activity_name, "Hill repeats");
}

#[test]
fn a_deferral_names_the_time_its_refusal_lifts() {
    let until = chrono::Utc::now() + chrono::Duration::minutes(5);
    let deferred = FfiCallOutcome::from_error(&NetError::Deferred { until });
    assert_eq!(deferred.kind, FfiCallKind::RateLimited);
    assert_eq!(deferred.retry_at_ms, Some(until.timestamp_millis() as f64));
}

#[test]
fn a_429_the_retries_ran_out_on_takes_the_cooldown_time() {
    let cooldown_ends = chrono::Utc::now() + chrono::Duration::minutes(2);
    let limited = with_refusal_lift(
        FfiCallOutcome::from_error(&NetError::RateLimited),
        cooldown_ends,
    );
    assert_eq!(limited.kind, FfiCallKind::RateLimited);
    assert_eq!(
        limited.retry_at_ms,
        Some(cooldown_ends.timestamp_millis() as f64)
    );

    // A deferral already carries its own time, which the cooldown does not replace.
    let until = chrono::Utc::now() + chrono::Duration::minutes(5);
    let deferred = with_refusal_lift(
        FfiCallOutcome::from_error(&NetError::Deferred { until }),
        cooldown_ends,
    );
    assert_eq!(deferred.retry_at_ms, Some(until.timestamp_millis() as f64));

    // A failure that is not a refusal names no time.
    let offline = with_refusal_lift(
        FfiCallOutcome::from_error(&NetError::Transport("dns".to_string())),
        cooldown_ends,
    );
    assert_eq!(offline.retry_at_ms, None);
}

/// `FinishGuard` acts on the process-wide `SYNC_SERVICE`, so this test
/// holds the shared test lock.
#[test]
fn a_panicking_sync_task_releases_the_running_slot() {
    let _serial = crate::test_globals::serial_global_state();
    assert!(SYNC_SERVICE.try_begin());
    assert_eq!(SYNC_SERVICE.snapshot().state, SyncState::Syncing);

    let outcome = std::panic::catch_unwind(|| {
        let _guard = FinishGuard;
        panic!("perform_sync blew up");
    });
    assert!(outcome.is_err());

    let s = SYNC_SERVICE.snapshot();
    assert_eq!(
        s.state,
        SyncState::Idle,
        "a wedged slot never returns to idle"
    );
    assert_eq!(s.last_error.as_deref(), Some("sync task panicked"));
    assert!(
        SYNC_SERVICE.try_begin(),
        "every later sync for the session is refused without the guard"
    );
    SYNC_SERVICE.finish(SyncState::Idle, None, false);
}

/// Expected behaviour: a service answers parked from the park until a new
/// sign-in releases it, and a run begun while parked ends without taking a step.
#[test]
fn a_parked_service_says_so_until_released() {
    let svc = signed_in_service();
    assert!(!svc.is_parked());
    svc.park_auth_expired_now();
    assert!(svc.is_parked());
    svc.release_auth_park();
    assert!(!svc.is_parked());
}

/// Expected behaviour: the count of activities the last download held back is
/// the one the library stores, and zero before any download.
#[test]
fn the_held_back_count_is_read_from_the_library() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("held_back_count.db");
    assert_eq!(read_held_back_in_last_download(), 0);
    crate::persistence::with_persistent_engine(|engine| {
        crate::persistence::activity_held_back::add_to_last_download(&engine.db, 3)
            .expect("the first page's count");
        crate::persistence::activity_held_back::add_to_last_download(&engine.db, 2)
            .expect("the second page's count");
    })
    .expect("the engine");
    assert_eq!(read_held_back_in_last_download(), 5);
    assert_eq!(SYNC_SERVICE.snapshot().held_back_in_last_download, 5);
}

/// Expected behaviour: a webhook for an activity whose stored body says Garmin
/// supplied it starts a Garmin pass, and one for an activity intervals.icu
/// supplied, or one the library lacks, starts none.
#[test]
fn a_webhook_starts_a_garmin_pass_only_for_a_garmin_activity() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("webhook_pull.db");
    crate::persistence::with_persistent_engine(|engine| {
        for (id, raw) in [
            ("g1", r#"{"source":"GARMIN_CONNECT"}"#),
            ("w1", r#"{"source":"STRAVA"}"#),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, ?2)",
                    rusqlite::params![id, raw],
                )
                .expect("the body");
        }
    })
    .expect("the engine");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.any_request();
        then.status(401);
    });
    let governor = Arc::new(
        Governor::new(1000, Box::new(NoopPolicy)).with_garmin_gap(std::time::Duration::ZERO),
    );
    crate::net::garmin_key::GARMIN_KEY.hold(crate::net::garmin::GarminClient::with_governor(
        server.base_url(),
        "pasted-key",
        governor,
    ));
    let manager = SyncManager::new();

    assert!(!manager.pull_garmin_for_activity("w1".into()));
    assert!(!manager.pull_garmin_for_activity("missing".into()));
    assert!(manager.pull_garmin_for_activity("g1".into()));

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while crate::net::garmin::pull::state() == crate::net::garmin::pull::PullState::Running {
        assert!(std::time::Instant::now() < deadline, "the pass never ended");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    crate::net::garmin_key::clear_garmin_key();
}

/// Scenario: a pass is deferred to tomorrow's reset, then the day cap is
/// lifted on a key sign-in.
///
/// Expected behaviour: the pending wake comes forward to now. The originals
/// waiver is refused on an OAuth sign-in and on a key with the cap down, and
/// is cleared when the cap is put back.
#[test]
fn lifting_the_cap_resumes_held_downloads_and_the_originals_waiver_follows_it() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("originals_waiver.db");
    let _base = test_base_url("http://127.0.0.1:9".to_string());
    let _live = governor::GOVERNOR.live_budget();
    let manager = SyncManager::new();
    let waived = || governor::GOVERNOR.originals_share_waived(governor::GOVERNOR.now());

    give_credentials("oauth", "t".into(), "i1".into()).unwrap();
    assert!(manager.download_every_original_now().is_err());
    give_credentials("api_key", "k".into(), "i1".into()).unwrap();
    assert!(
        manager.download_every_original_now().is_err(),
        "the cap is still down"
    );
    assert!(!waived());

    let tomorrow = chrono::Utc::now() + chrono::Duration::hours(12);
    crate::net::resume::resume_at(tomorrow);
    manager.set_backfill_cap_lifted(true).unwrap();
    let wake = crate::net::resume::pending_wake().expect("a wake is pending");
    assert!(
        wake <= chrono::Utc::now(),
        "lifting the cap brings the wake to now"
    );

    manager.download_every_original_now().unwrap();
    assert!(waived());
    manager.set_backfill_cap_lifted(false).unwrap();
    assert!(!waived(), "putting the cap back clears the waiver");
    manager.clear_credentials();
}

fn stored_page(id: &str, day: &str) -> (String, i64, String) {
    let start = format!("{day}T08:00:00");
    let date = start_date_to_timestamp(Some(&start)).unwrap();
    let body = json!({"id": id, "type": "Ride", "name": "Loop", "start_date_local": start});
    (id.to_string(), date, body.to_string())
}

/// Scenario: a sync brings one new activity and its census finds another
/// gone from intervals.icu.
///
/// Expected behaviour: the run reads one added and one retired, names the
/// added activity, and the removal's history row carries the run's key.
#[test]
fn a_sync_names_what_it_added_and_the_census_removed() {
    use crate::persistence::job_runs::{BackgroundJob, RunItemRole};
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("sync-names-changes.db");
    let gone = stored_page("gone", "2025-01-10");
    let fresh = stored_page("fresh", "2025-01-11");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .store_synced_activity_bodies(
                "i1",
                &[gone],
                &["gone".to_string()],
                vec![crate::ActivityMetrics {
                    activity_id: "gone".into(),
                    ..Default::default()
                }],
            )
            .unwrap();
        crate::persistence::library_sources::add(
            &engine.db,
            crate::persistence::library_sources::FfiSourceKind::Intervals,
            None,
            None,
            1,
        )
        .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activities
                 (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES ('gone', 'Ride', 0, 0, 0, 0, 1736496000)",
                [],
            )
            .unwrap();
        crate::persistence::ride_sources::link_intervals(&engine.db, "gone", "gone", 0).unwrap();
    })
    .unwrap();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([
            {"id": "fresh", "start_date_local": "2025-01-11T08:00:00", "icu_sync_date": "v1"}
        ]));
    });

    crate::net::sync::test_hold_sync_slot();
    let outcome = crate::runtime::block_on(sync_activity_history_summary(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
    ))
    .expect("census");
    assert_eq!(outcome.removed, vec!["gone".to_string()]);
    let key = SYNC_SERVICE.run_key().expect("the run's key");
    let stored = crate::persistence::with_persistent_engine(|engine| {
        engine
            .store_synced_activity_bodies_counted(
                "i1",
                &[fresh],
                &["fresh".to_string()],
                vec![crate::ActivityMetrics {
                    activity_id: "fresh".into(),
                    ..Default::default()
                }],
            )
            .unwrap()
    })
    .unwrap();
    SYNC_SERVICE.note_bodies_stored(&stored);
    SYNC_SERVICE.finish(SyncState::Idle, None, true);

    crate::persistence::with_persistent_engine(|engine| {
        let runs =
            crate::persistence::job_runs::job_run_history_of(&engine.db, BackgroundJob::Sync, 5)
                .unwrap();
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert_eq!((runs[0].added, runs[0].retired), (1, 1));
        let items = crate::persistence::job_runs::job_run_items(&engine.db, runs[0].id.0 as i64)
            .unwrap()
            .unwrap();
        let added: Vec<_> = items
            .items
            .iter()
            .filter(|item| item.role == RunItemRole::Added)
            .map(|item| item.id.as_str())
            .collect();
        assert_eq!(added, vec!["fresh"]);
        let rows = crate::persistence::activities::pooled::changes_of(&engine.db, "gone").unwrap();
        assert_eq!(rows.len(), 1, "{rows:?}");
        assert_eq!(rows[0].run_key.as_deref(), Some(key.as_str()));
    })
    .unwrap();
}
