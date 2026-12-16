//! Scenario: a library holds an intervals.icu account and a Garmin key, and
//! the athlete removes one and later adds it back.
//!
//! Expected behaviour: removing a source disables its row and stamps it, the
//! other source stays connected, no activity either brought is touched, and
//! adding it back is the same row connected again.

use super::{
    FfiSourceAdd, FfiSourceKind, FfiSourceRun, FfiSourceScheme, PlatformReads, add, cursor_delete,
    cursor_get, cursor_set, get, is_enabled, library_state, library_state_in, list, remove,
    remove_source, ride_fates, stamp_error, stamp_platform_source, stamp_success,
};
use crate::net::sync::FfiSyncErrorReason;
use crate::persistence::PersistentEngine;
use rusqlite::Connection;

fn activities(db: &Connection) -> i64 {
    db.query_row("SELECT count(*) FROM activities", [], |row| row.get(0))
        .expect("count")
}

fn store_ride(db: &Connection, id: &str) {
    db.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES (?1, 'Ride', 0, 0, 0, 0)",
        [id],
    )
    .expect("store ride");
}

#[test]
fn removing_intervals_leaves_garmin_connected_and_every_ride() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("i4242"),
        100,
    )
    .unwrap();
    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        None,
        200,
    )
    .unwrap();
    store_ride(db, "i1");
    store_ride(db, "src-garmin-7");

    assert!(remove(db, FfiSourceKind::Intervals, 300).unwrap());

    assert!(is_enabled(db, FfiSourceKind::Garmin).unwrap());
    assert!(!is_enabled(db, FfiSourceKind::Intervals).unwrap());
    let intervals = get(db, FfiSourceKind::Intervals)
        .unwrap()
        .expect("row kept");
    assert_eq!(intervals.removed_at, Some(300.0));
    assert_eq!(intervals.account_ref.as_deref(), Some("i4242"));
    assert_eq!(activities(db), 2);
    let kinds: Vec<(FfiSourceKind, bool)> = list(db)
        .unwrap()
        .iter()
        .map(|s| (s.kind, s.enabled))
        .collect();
    assert_eq!(
        kinds,
        vec![
            (FfiSourceKind::Garmin, true),
            (FfiSourceKind::Intervals, false)
        ]
    );
}

#[test]
fn adding_a_removed_source_back_connects_the_same_row() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        Some("i4242"),
        100,
    )
    .unwrap();
    remove(db, FfiSourceKind::Intervals, 200).unwrap();

    assert_eq!(
        add(
            db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::ApiKey),
            None,
            300
        )
        .unwrap(),
        FfiSourceAdd::Reconnected
    );

    let source = get(db, FfiSourceKind::Intervals).unwrap().expect("row");
    assert!(source.enabled);
    assert_eq!(source.removed_at, None);
    assert_eq!(source.added_at, 300.0);
    assert_eq!(source.scheme, Some(FfiSourceScheme::ApiKey));
    assert_eq!(
        source.account_ref.as_deref(),
        Some("i4242"),
        "an account left out stays"
    );
    assert_eq!(list(db).unwrap().len(), 1);
}

#[test]
fn adding_a_connected_source_again_writes_nothing_and_keeps_when_it_was_added() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();

    assert_eq!(
        add(db, FfiSourceKind::Files, None, None, 200).unwrap(),
        FfiSourceAdd::Unchanged
    );
    assert!(
        !remove(db, FfiSourceKind::Phone, 200).unwrap(),
        "a source never added"
    );
    assert_eq!(
        get(db, FfiSourceKind::Files).unwrap().unwrap().added_at,
        100.0
    );
}

#[test]
fn switching_the_scheme_keeps_the_source_connected_since_it_was_added() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("i4242"),
        100,
    )
    .unwrap();

    assert_eq!(
        add(
            db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("i4242"),
            200
        )
        .unwrap(),
        FfiSourceAdd::Updated
    );

    let source = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(source.scheme, Some(FfiSourceScheme::Oauth));
    assert_eq!(source.added_at, 100.0);
}

#[test]
fn a_cleared_library_has_no_sources() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add(
        &engine.db,
        FfiSourceKind::Intervals,
        None,
        Some("i4242"),
        100,
    )
    .unwrap();

    engine.clear().expect("clear");

    assert!(list(&engine.db).unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_imported_file_and_a_recorded_ride_connect_their_sources_as_their_holders_are_stored() {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    store_ride(db, "i1");
    store_ride(db, "src-file-0123456789abcdef");
    store_ride(db, "local-ab12");
    assert!(
        list(db).unwrap().is_empty(),
        "a key's shape connects nothing without its holder"
    );

    record(
        db,
        "src-file-0123456789abcdef",
        FfiSourceKind::Files,
        "",
        "0123",
        100,
    )
    .unwrap();
    record(db, "local-ab12", FfiSourceKind::Phone, "", "rec-ab12", 100).unwrap();

    assert!(is_enabled(db, FfiSourceKind::Files).unwrap());
    assert!(is_enabled(db, FfiSourceKind::Phone).unwrap());

    remove(db, FfiSourceKind::Files, 100).unwrap();
    remove(db, FfiSourceKind::Phone, 100).unwrap();
    store_ride(db, "src-file-fedcba9876543210");
    store_ride(db, "local-cd34");
    assert!(!is_enabled(db, FfiSourceKind::Files).unwrap());
    assert!(!is_enabled(db, FfiSourceKind::Phone).unwrap());

    record(
        db,
        "src-file-fedcba9876543210",
        FfiSourceKind::Files,
        "",
        "fedc",
        200,
    )
    .unwrap();
    record(db, "local-cd34", FfiSourceKind::Phone, "", "rec-cd34", 200).unwrap();
    for kind in [FfiSourceKind::Files, FfiSourceKind::Phone] {
        let source = get(db, kind).unwrap().unwrap();
        assert!(source.enabled, "a later holder connects {kind:?} again");
        assert_eq!(source.removed_at, None);
    }
}

#[test]
fn a_file_linked_into_a_synced_ride_connects_the_files_source() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    store_ride(db, "i1");

    crate::persistence::ride_sources::record(db, "i1", FfiSourceKind::Files, "", "c0ffee", 100)
        .unwrap();

    assert!(is_enabled(db, FfiSourceKind::Files).unwrap());
    assert!(
        !is_enabled(db, FfiSourceKind::Phone).unwrap(),
        "a linked file connects only the files source"
    );
}

#[test]
fn intervals_gives_a_library_wellness_and_files_and_rides_do_not() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    assert!(!super::wellness_source(db).unwrap().available);

    store_ride(db, "src-file-0123456789abcdef");
    add(db, FfiSourceKind::Phone, None, None, 100).unwrap();
    assert!(
        !super::wellness_source(db).unwrap().available,
        "files and recorded rides carry no wellness"
    );

    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("i4242"),
        100,
    )
    .unwrap();
    let source = super::wellness_source(db).unwrap();
    assert!(source.available);
    assert_eq!(source.kind, Some(FfiSourceKind::Intervals));

    remove(db, FfiSourceKind::Intervals, 200).unwrap();
    assert!(
        !super::wellness_source(db).unwrap().available,
        "a removed source stops serving wellness"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_source_keeps_its_wellness_on_the_surfaces_named_by_its_source() {
    use crate::persistence::wellness_resolve::Source;
    use crate::persistence::wellness_store::{UpstreamDay, resolve_all, write_upstream_days};

    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();
    let days: Vec<UpstreamDay> = (1..=30)
        .map(|d| UpstreamDay {
            date: format!("2026-06-{d:02}"),
            hrv: Some(50.0 + f64::from(d)),
            ..UpstreamDay::default()
        })
        .collect();
    write_upstream_days(db, Source::GARMIN, &days).unwrap();
    resolve_all(db).unwrap();

    remove(db, FfiSourceKind::Garmin, 200).unwrap();
    let held = super::wellness_source(db).unwrap();
    assert!(held.available, "held rows keep the surfaces");
    assert_eq!(held.kind, Some(FfiSourceKind::Garmin));
    assert!(!held.self_report);

    let shown = crate::persistence::wellness::pooled::wellness_days(db, "2026-06-01", "2026-06-30")
        .unwrap();
    assert_eq!(shown.len(), 30);
    assert!(
        shown
            .iter()
            .all(|d| d.hrv.is_some() && d.hrv_source == Some(FfiSourceKind::Garmin))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn held_intervals_rows_keep_self_report_after_removal_and_enabled_sources_win() {
    use crate::persistence::wellness_resolve::Source;
    use crate::persistence::wellness_store::{UpstreamDay, write_upstream_days};

    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    db.execute(
        "INSERT INTO wellness_intervals (date, hrv) VALUES ('2026-06-01', 60.0)",
        [],
    )
    .unwrap();
    let held = super::wellness_source(db).unwrap();
    assert_eq!(held.kind, Some(FfiSourceKind::Intervals));
    assert!(held.self_report);

    write_upstream_days(
        db,
        Source::GARMIN,
        &[UpstreamDay {
            date: "2026-06-02".into(),
            hrv: Some(55.0),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
    assert_eq!(
        super::wellness_source(db).unwrap().kind,
        Some(FfiSourceKind::Garmin),
        "the newest held row names the kind when nothing is enabled"
    );

    add(db, FfiSourceKind::AppleHealth, None, None, 100).unwrap();
    let enabled = super::wellness_source(db).unwrap();
    assert_eq!(enabled.kind, Some(FfiSourceKind::AppleHealth));
    assert!(
        enabled.self_report,
        "held intervals.icu rows keep self-report while another source is enabled"
    );
}

#[test]
fn an_enabled_apple_health_source_gives_a_library_wellness_without_self_report() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::AppleHealth, None, None, 100).unwrap();

    let apple = super::wellness_source(db).unwrap();
    assert!(apple.available);
    assert_eq!(apple.kind, Some(FfiSourceKind::AppleHealth));
    assert!(!apple.self_report);

    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        None,
        200,
    )
    .unwrap();
    assert_eq!(
        super::wellness_source(db).unwrap().kind,
        Some(FfiSourceKind::Garmin),
        "a Garmin key wins over the phone's health store"
    );

    remove(db, FfiSourceKind::Garmin, 300).unwrap();
    remove(db, FfiSourceKind::AppleHealth, 400).unwrap();
    assert!(!super::wellness_source(db).unwrap().available);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_enabled_health_connect_source_alone_gives_a_library_wellness() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::HealthConnect, None, None, 100).unwrap();

    let connect = super::wellness_source(db).unwrap();
    assert!(connect.available);
    assert_eq!(connect.kind, Some(FfiSourceKind::HealthConnect));
    assert!(!connect.self_report);
}

#[test]
fn a_connected_garmin_key_gives_a_library_wellness_without_self_report() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();

    let garmin = super::wellness_source(db).unwrap();
    assert!(garmin.available);
    assert_eq!(garmin.kind, Some(FfiSourceKind::Garmin));
    assert!(!garmin.self_report, "a Garmin key serves no self-report");

    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("i4242"),
        200,
    )
    .unwrap();
    let both = super::wellness_source(db).unwrap();
    assert_eq!(
        both.kind,
        Some(FfiSourceKind::Intervals),
        "intervals.icu serves wellness when both are connected"
    );
    assert!(both.self_report);

    remove(db, FfiSourceKind::Intervals, 300).unwrap();
    assert_eq!(
        super::wellness_source(db).unwrap().kind,
        Some(FfiSourceKind::Garmin)
    );

    remove(db, FfiSourceKind::Garmin, 400).unwrap();
    store_ride(db, "src-file-0123456789abcdef");
    let none = super::wellness_source(db).unwrap();
    assert!(!none.available);
    assert_eq!(none.kind, None);
    assert!(!none.self_report);
}

#[test]
fn a_synced_page_records_the_intervals_source_of_each_ride() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let body = r#"{"id":"i77","type":"Ride"}"#.to_string();
    engine
        .store_synced_activity_bodies(
            "i1",
            &[("i77".to_string(), 1_700_000_000, body)],
            &["i77".to_string()],
            vec![crate::ActivityMetrics {
                activity_id: "i77".to_string(),
                date: 1_700_000_000,
                sport_type: "Ride".to_string(),
                ..Default::default()
            }],
        )
        .unwrap();
    assert!(
        crate::persistence::ride_sources::holds(&engine.db, FfiSourceKind::Intervals, "", "i77")
            .unwrap()
    );
}

#[test]
fn a_source_keeps_its_checkpoints_in_its_row_and_a_removed_one_keeps_them() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Garmin, None, None, 100).unwrap();
    let mark = "veloq-garmin-pull-watermark";

    assert_eq!(cursor_get(db, FfiSourceKind::Garmin, mark).unwrap(), None);
    cursor_set(db, FfiSourceKind::Garmin, mark, "2026-10-01", 101).unwrap();
    cursor_set(db, FfiSourceKind::Garmin, "veloq-garmin-pulled", "7", 101).unwrap();
    cursor_set(db, FfiSourceKind::Garmin, mark, "2026-10-02", 102).unwrap();
    remove(db, FfiSourceKind::Garmin, 103).unwrap();

    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, mark)
            .unwrap()
            .as_deref(),
        Some("2026-10-02")
    );
    cursor_delete(db, FfiSourceKind::Garmin, mark).unwrap();
    assert_eq!(cursor_get(db, FfiSourceKind::Garmin, mark).unwrap(), None);
    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "veloq-garmin-pulled")
            .unwrap()
            .as_deref(),
        Some("7")
    );
    let settings: i64 = db
        .query_row(
            "SELECT count(*) FROM settings WHERE key LIKE 'veloq-garmin-%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(settings, 0);
}

#[test]
fn a_checkpoint_written_before_the_row_exists_connects_the_source() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;

    cursor_set(db, FfiSourceKind::Garmin, "k", "v", 500).unwrap();

    let row = get(db, FfiSourceKind::Garmin).unwrap().expect("row");
    assert!(row.enabled);
    assert_eq!(row.added_at, 500.0);
    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "k")
            .unwrap()
            .as_deref(),
        Some("v")
    );
}

#[test]
fn a_failure_keeps_the_last_success_and_the_next_success_clears_the_error() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();

    stamp_success(db, FfiSourceKind::Intervals, 200).unwrap();
    stamp_error(db, FfiSourceKind::Intervals, FfiSyncErrorReason::Network).unwrap();
    let failed = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(failed.last_success_at, Some(200.0));
    assert_eq!(failed.last_error.as_deref(), Some("network"));
    assert_eq!(failed.last_error_reason, Some(FfiSyncErrorReason::Network));

    stamp_success(db, FfiSourceKind::Intervals, 300).unwrap();
    let healed = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(healed.last_success_at, Some(300.0));
    assert_eq!(healed.last_error, None);
    assert_eq!(healed.last_error_reason, None);
}

#[test]
fn a_stamp_for_a_source_the_library_lacks_writes_nothing() {
    let engine = PersistentEngine::in_memory().expect("engine");

    stamp_success(&engine.db, FfiSourceKind::Garmin, 1).unwrap();
    stamp_error(
        &engine.db,
        FfiSourceKind::Garmin,
        FfiSyncErrorReason::Internal,
    )
    .unwrap();

    assert!(list(&engine.db).unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_platform_source_connects_under_its_own_word_with_no_scheme() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    assert_eq!(
        add(db, FfiSourceKind::HealthConnect, None, None, 100).unwrap(),
        FfiSourceAdd::Added
    );

    let source = get(db, FfiSourceKind::HealthConnect)
        .unwrap()
        .expect("row written");
    assert!(source.enabled);
    assert_eq!(source.scheme, None);
    assert_eq!(FfiSourceKind::HealthConnect.as_str(), "health_connect");
    assert_eq!(
        FfiSourceKind::parse("health_connect"),
        Some(FfiSourceKind::HealthConnect)
    );
    assert!(is_enabled(db, FfiSourceKind::HealthConnect).unwrap());
}

#[test]
fn apple_health_is_a_source_kind_with_its_own_word() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    assert_eq!(
        add(db, FfiSourceKind::AppleHealth, None, None, 100).unwrap(),
        FfiSourceAdd::Added
    );

    let source = get(db, FfiSourceKind::AppleHealth)
        .unwrap()
        .expect("row written");
    assert!(source.enabled);
    assert_eq!(FfiSourceKind::AppleHealth.as_str(), "apple_health");
    assert_eq!(
        FfiSourceKind::parse("apple_health"),
        Some(FfiSourceKind::AppleHealth)
    );
    assert!(is_enabled(db, FfiSourceKind::AppleHealth).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_with_only_files_enabled_has_no_wellness_source() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    let source = super::wellness_source(db).unwrap();
    assert!(!source.available);
    assert_eq!(source.kind, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn serving_kinds_keep_the_order_the_wellness_values_resolve_in() {
    use crate::persistence::wellness_resolve::{Group, Order};
    let vitals: Vec<&str> = Order::default()
        .of(Group::Hrv)
        .iter()
        .map(|s| s.as_str())
        .collect();
    let mut from = 0;
    for (kind, _) in super::SERVING {
        let at = vitals[from..]
            .iter()
            .position(|word| *word == kind.as_str())
            .unwrap_or_else(|| {
                panic!("{} is out of order in the vitals precedence", kind.as_str())
            });
        from += at + 1;
    }
}

fn entry(kind: FfiSourceKind, enabled: bool) -> super::FfiLibrarySourceEntry {
    super::FfiLibrarySourceEntry {
        kind,
        scheme: None,
        account_ref: None,
        enabled,
        state: if enabled {
            super::FfiSourceState::Connected
        } else {
            super::FfiSourceState::Removed
        },
        added_at: 1.0,
        removed_at: None,
        last_success_at: None,
        last_error: None,
        last_error_reason: None,
        needs_access: false,
        run: FfiSourceRun::Idle,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rejected_garmin_key_is_the_only_failure_the_library_lists() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();
    stamp_success(db, FfiSourceKind::Intervals, 200).unwrap();
    stamp_error(db, FfiSourceKind::Garmin, FfiSyncErrorReason::Unauthorized).unwrap();

    let state = library_state(&list(db).unwrap(), false);

    assert_eq!(state.failed.len(), 1);
    assert_eq!(state.failed[0].kind, FfiSourceKind::Garmin);
    assert_eq!(state.failed[0].reason, FfiSyncErrorReason::Unauthorized);
    assert!(!state.running);
    assert_eq!(state.resumes_at_ms, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn stored_text_that_is_not_a_reason_word_reads_as_internal() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    db.execute(
        "UPDATE library_sources SET last_error = 'Activities: timed out' WHERE kind = 'intervals'",
        [],
    )
    .unwrap();

    let row = get(db, FfiSourceKind::Intervals).unwrap().unwrap();

    assert_eq!(row.last_error.as_deref(), Some("Activities: timed out"));
    assert_eq!(row.last_error_reason, Some(FfiSyncErrorReason::Internal));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_reason_survives_a_stamp_and_a_read() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Garmin, None, None, 100).unwrap();
    for reason in FfiSyncErrorReason::ALL {
        stamp_error(db, FfiSourceKind::Garmin, reason).unwrap();
        let row = get(db, FfiSourceKind::Garmin).unwrap().unwrap();
        assert_eq!(row.last_error_reason, Some(reason));
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_paused_source_carries_the_resume_time_and_is_not_failed() {
    let mut paused = entry(FfiSourceKind::Garmin, true);
    paused.last_error = Some("rate_limited".into());
    paused.last_error_reason = Some(FfiSyncErrorReason::RateLimited);
    paused.run = FfiSourceRun::Paused {
        resumes_at_ms: 9000.0,
    };
    let mut later = entry(FfiSourceKind::Intervals, true);
    later.run = FfiSourceRun::Paused {
        resumes_at_ms: 5000.0,
    };

    let state = library_state(&[paused, later], false);

    assert!(state.failed.is_empty());
    assert!(!state.running);
    assert_eq!(state.resumes_at_ms, Some(5000.0));
    assert_eq!(state.resumes_kind, Some(FfiSourceKind::Intervals));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_running_source_makes_the_library_run() {
    let mut running = entry(FfiSourceKind::Intervals, true);
    running.run = FfiSourceRun::Running;

    assert!(library_state(&[running, entry(FfiSourceKind::Garmin, true)], false).running);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_read_makes_the_library_run_until_it_ends_either_way() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    let reads = PlatformReads::new();
    add(db, FfiSourceKind::HealthConnect, None, None, 100).unwrap();
    let running = |reads: &PlatformReads| {
        let mut sources = list(db).unwrap();
        for source in &mut sources {
            source.run = reads.run(source.kind);
        }
        library_state(&sources, false).running
    };

    for reason in [None, Some(FfiSyncErrorReason::Internal)] {
        reads.begin(FfiSourceKind::HealthConnect).unwrap();
        assert!(running(&reads));
        reads
            .finish(db, FfiSourceKind::HealthConnect, reason, 200)
            .unwrap();
        assert!(!running(&reads));
    }
    assert!(reads.begin(FfiSourceKind::Garmin).is_err());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_disabled_source_with_an_error_is_never_listed() {
    let mut removed = entry(FfiSourceKind::Garmin, false);
    removed.last_error_reason = Some(FfiSyncErrorReason::Unauthorized);
    removed.run = FfiSourceRun::Running;

    let state = library_state(&[removed], false);

    assert!(state.failed.is_empty());
    assert!(!state.running);
}

fn connect_intervals(db: &Connection, account: &str, now: i64) -> FfiSourceAdd {
    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        Some(account),
        now,
    )
    .unwrap()
}

fn holder_of(db: &Connection, activity_id: &str) -> (String, Option<i64>, bool) {
    let holder = crate::persistence::ride_sources::holders_of(db, activity_id)
        .unwrap()
        .remove(0);
    (holder.account_ref, holder.gone_at, holder.connected)
}

/// A library with an intervals.icu account `a1` holding `i1` with a track, and
/// an imported file's ride.
fn library_with_first_account() -> PersistentEngine {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    store_ride(db, "i1");
    store_ride(db, "src-file-0123456789abcdef");
    db.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES ('i1', x'00', 1)",
        [],
    )
    .unwrap();
    record(db, "i1", FfiSourceKind::Intervals, "a1", "i1", 100).unwrap();
    record(
        db,
        "src-file-0123456789abcdef",
        FfiSourceKind::Files,
        "",
        "0123",
        100,
    )
    .unwrap();
    engine
}

#[test]
fn connecting_another_account_departs_the_first_accounts_rides_and_deletes_nothing() {
    let mut engine = library_with_first_account();

    assert_eq!(
        connect_intervals(&engine.db, "a2", 200),
        FfiSourceAdd::Replaced {
            previous_account: "a1".to_string(),
            rides_kept: 1
        }
    );

    let db = &engine.db;
    assert_eq!(activities(db), 2);
    assert_eq!(holder_of(db, "i1"), ("a1".to_string(), Some(200), false));
    assert_eq!(
        holder_of(db, "src-file-0123456789abcdef"),
        (String::new(), None, true)
    );
    assert!(!crate::persistence::streams::source_refills(db, "i1").unwrap());
    let source = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(source.account_ref.as_deref(), Some("a2"));
    assert_eq!(source.added_at, 200.0);

    engine.clear_derived().unwrap();
    assert_eq!(
        activities(&engine.db),
        2,
        "a derived clear keeps both rides"
    );
    let tracks: i64 = engine
        .db
        .query_row("SELECT count(*) FROM gps_tracks", [], |row| row.get(0))
        .unwrap();
    assert_eq!(tracks, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn connecting_the_same_account_again_departs_nothing() {
    let engine = library_with_first_account();

    assert_eq!(
        connect_intervals(&engine.db, "a1", 200),
        FfiSourceAdd::Unchanged
    );

    assert_eq!(holder_of(&engine.db, "i1"), ("a1".to_string(), None, true));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn connecting_the_second_account_twice_departs_once() {
    let engine = library_with_first_account();
    connect_intervals(&engine.db, "a2", 200);

    assert_eq!(
        connect_intervals(&engine.db, "a2", 300),
        FfiSourceAdd::Unchanged
    );

    assert_eq!(holder_of(&engine.db, "i1").1, Some(200));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_new_account_starts_without_the_old_accounts_checkpoints() {
    let engine = library_with_first_account();
    let db = &engine.db;
    cursor_set(db, FfiSourceKind::Intervals, "window", "w1", 100).unwrap();
    stamp_success(db, FfiSourceKind::Intervals, 150).unwrap();
    stamp_error(db, FfiSourceKind::Intervals, FfiSyncErrorReason::Network).unwrap();

    connect_intervals(db, "a2", 200);

    let source = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(source.last_success_at, None);
    assert_eq!(source.last_error, None);
    assert_eq!(
        cursor_get(db, FfiSourceKind::Intervals, "window").unwrap(),
        None
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn going_back_to_the_first_account_departs_the_second_and_a_sync_holds_the_ride_again() {
    use crate::persistence::ride_sources::record;
    let engine = library_with_first_account();
    let db = &engine.db;
    connect_intervals(db, "a2", 200);
    record(db, "i2", FfiSourceKind::Intervals, "a2", "i2", 250).unwrap();

    assert_eq!(
        connect_intervals(db, "a1", 300),
        FfiSourceAdd::Replaced {
            previous_account: "a2".to_string(),
            rides_kept: 1
        }
    );

    assert_eq!(holder_of(db, "i2"), ("a2".to_string(), Some(300), false));
    assert_eq!(holder_of(db, "i1"), ("a1".to_string(), Some(200), false));
    record(db, "i1", FfiSourceKind::Intervals, "a1", "i1", 400).unwrap();
    assert_eq!(holder_of(db, "i1"), ("a1".to_string(), None, true));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_blank_account_keeps_the_rows_account_and_departs_nothing() {
    let engine = library_with_first_account();
    let db = &engine.db;

    assert_eq!(
        add(
            db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("  "),
            200
        )
        .unwrap(),
        FfiSourceAdd::Unchanged
    );
    assert_eq!(
        add(db, FfiSourceKind::Intervals, None, None, 200).unwrap(),
        FfiSourceAdd::Updated,
        "a scheme left out is still a change to the row"
    );

    assert_eq!(holder_of(db, "i1"), ("a1".to_string(), None, true));
    assert_eq!(
        get(db, FfiSourceKind::Intervals)
            .unwrap()
            .unwrap()
            .account_ref
            .as_deref(),
        Some("a1")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_row_with_no_account_takes_the_first_account_without_a_departure() {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, None, 100).unwrap();
    store_ride(db, "i1");
    record(db, "i1", FfiSourceKind::Intervals, "", "i1", 100).unwrap();

    assert_eq!(connect_intervals(db, "a1", 200), FfiSourceAdd::Updated);

    assert_eq!(holder_of(db, "i1"), (String::new(), None, true));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_source_connected_as_another_account_departs_the_first_accounts_rides() {
    let engine = library_with_first_account();
    let db = &engine.db;
    remove(db, FfiSourceKind::Intervals, 150).unwrap();

    assert_eq!(
        connect_intervals(db, "a2", 200),
        FfiSourceAdd::Replaced {
            previous_account: "a1".to_string(),
            rides_kept: 1
        }
    );

    assert_eq!(holder_of(db, "i1"), ("a1".to_string(), Some(200), false));
    assert!(is_enabled(db, FfiSourceKind::Intervals).unwrap());
    assert_eq!(
        get(db, FfiSourceKind::Intervals)
            .unwrap()
            .unwrap()
            .removed_at,
        None
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_platform_source_is_stamped_with_a_success_or_a_reason() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::HealthConnect, None, None, 100).unwrap();

    stamp_platform_source(db, FfiSourceKind::HealthConnect, None, 200).unwrap();
    let stamped = get(db, FfiSourceKind::HealthConnect).unwrap().unwrap();
    assert_eq!(stamped.last_success_at, Some(200.0));
    assert_eq!(stamped.last_error, None);

    stamp_platform_source(
        db,
        FfiSourceKind::HealthConnect,
        Some(FfiSyncErrorReason::PermissionWithdrawn),
        300,
    )
    .unwrap();
    let failed = get(db, FfiSourceKind::HealthConnect).unwrap().unwrap();
    assert_eq!(failed.last_success_at, Some(200.0));
    assert_eq!(
        failed.last_error_reason,
        Some(FfiSyncErrorReason::PermissionWithdrawn)
    );

    stamp_platform_source(db, FfiSourceKind::HealthConnect, None, 400).unwrap();
    let healed = get(db, FfiSourceKind::HealthConnect).unwrap().unwrap();
    assert_eq!(healed.last_success_at, Some(400.0));
    assert_eq!(healed.last_error_reason, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_engine_pulled_source_refuses_a_platform_stamp() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    for kind in [
        FfiSourceKind::Intervals,
        FfiSourceKind::Garmin,
        FfiSourceKind::Files,
        FfiSourceKind::Phone,
    ] {
        add(db, kind, None, None, 100).unwrap();
        assert!(stamp_platform_source(db, kind, None, 200).is_err());
        assert_eq!(get(db, kind).unwrap().unwrap().last_success_at, None);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_platform_stamp_for_a_source_the_library_lacks_writes_nothing() {
    let engine = PersistentEngine::in_memory().expect("engine");
    stamp_platform_source(&engine.db, FfiSourceKind::AppleHealth, None, 1).unwrap();
    assert!(list(&engine.db).unwrap().is_empty());
}

/// Three rides on intervals.icu, one of them also held by a file, and one ride
/// held by a file alone.
fn library_with_shared_and_file_only_rides() -> PersistentEngine {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    for id in ["i1", "i2", "i3", "f1"] {
        store_ride(db, id);
    }
    for id in ["i1", "i2", "i3"] {
        record(db, id, FfiSourceKind::Intervals, "a1", id, 100).unwrap();
    }
    record(db, "i1", FfiSourceKind::Files, "", "h1", 100).unwrap();
    record(db, "f1", FfiSourceKind::Files, "", "h2", 100).unwrap();
    engine
}

#[test]
fn removing_a_source_answers_what_it_left_unheld_and_deletes_nothing() {
    let engine = library_with_shared_and_file_only_rides();

    let answer = remove_source(&engine.db, FfiSourceKind::Intervals, 200).unwrap();

    assert!(answer.removed);
    assert_eq!(answer.rides_left_unheld, 2);
    assert_eq!(answer.still_connected, vec![FfiSourceKind::Files]);
    assert_eq!(activities(&engine.db), 4);
    assert!(!is_enabled(&engine.db, FfiSourceKind::Intervals).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_a_removed_source_answers_nothing_and_changes_no_row() {
    let engine = library_with_shared_and_file_only_rides();
    remove_source(&engine.db, FfiSourceKind::Intervals, 200).unwrap();
    let before = get(&engine.db, FfiSourceKind::Intervals).unwrap();

    let again = remove_source(&engine.db, FfiSourceKind::Intervals, 300).unwrap();

    assert!(!again.removed);
    assert_eq!(again.rides_left_unheld, 0);
    assert_eq!(get(&engine.db, FfiSourceKind::Intervals).unwrap(), before);
    assert_eq!(activities(&engine.db), 4);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_a_source_the_library_never_had_answers_as_a_removed_one() {
    let engine = library_with_shared_and_file_only_rides();

    let answer = remove_source(&engine.db, FfiSourceKind::Garmin, 200).unwrap();

    assert!(!answer.removed);
    assert_eq!(answer.rides_left_unheld, 0);
    assert_eq!(
        answer.still_connected,
        vec![FfiSourceKind::Files, FfiSourceKind::Intervals]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_files_keeps_every_files_ride() {
    let engine = library_with_shared_and_file_only_rides();

    let answer = remove_source(&engine.db, FfiSourceKind::Files, 200).unwrap();

    assert!(answer.removed);
    assert_eq!(answer.rides_left_unheld, 1);
    assert_eq!(activities(&engine.db), 4);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_uploaded_from_a_dropped_original_keeps_its_data_after_removal_and_a_derived_clear() {
    let mut engine = library_with_shared_and_file_only_rides();
    engine
        .db
        .execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES ('i2', x'00', 1)",
            [],
        )
        .unwrap();

    remove_source(&engine.db, FfiSourceKind::Intervals, 200).unwrap();
    engine.clear_derived().unwrap();

    assert_eq!(activities(&engine.db), 4);
    let tracks: i64 = engine
        .db
        .query_row("SELECT count(*) FROM gps_tracks", [], |row| row.get(0))
        .unwrap();
    assert_eq!(tracks, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn ride_fates_count_the_rides_a_connected_source_sends_again_and_the_rest() {
    use crate::persistence::ride_sources::{depart, record};
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    for id in ["i1", "i2", "gone", "f1"] {
        store_ride(db, id);
    }
    record(db, "i1", FfiSourceKind::Intervals, "a1", "i1", 100).unwrap();
    record(db, "i2", FfiSourceKind::Intervals, "a1", "i2", 100).unwrap();
    record(db, "gone", FfiSourceKind::Intervals, "a1", "g1", 100).unwrap();
    depart(db, FfiSourceKind::Intervals, "a1", "g1", 150).unwrap();
    record(db, "f1", FfiSourceKind::Files, "", "h1", 100).unwrap();

    let fates = ride_fates(db).unwrap();

    assert_eq!(fates.returning, 2);
    assert_eq!(fates.for_good, 2);
    assert_eq!(fates.imported, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn ride_fates_of_an_empty_library_are_zero() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let fates = ride_fates(&engine.db).unwrap();
    assert_eq!((fates.returning, fates.for_good, fates.imported), (0, 0, 0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_held_by_a_removed_intervals_source_is_deleted_for_good() {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    store_ride(db, "i1");
    record(db, "i1", FfiSourceKind::Intervals, "a1", "i1", 100).unwrap();
    remove_source(db, FfiSourceKind::Intervals, 200).unwrap();

    let fates = ride_fates(db).unwrap();

    assert_eq!((fates.returning, fates.for_good), (0, 1));
}

fn placed(kind: FfiSourceKind, enabled: bool) -> super::PlacedSource<'static> {
    super::PlacedSource {
        kind,
        scheme: None,
        account_ref: None,
        enabled,
        added_at: 50,
        removed_at: None,
    }
}

fn needs_access(db: &Connection, kind: FfiSourceKind) -> bool {
    get(db, kind).unwrap().expect("a row").needs_access
}

/// Scenario: a backup restored onto a new phone carries a connected health
/// source, whose permission the phone's own store never carried.
/// Expected behaviour: each placed health source reads as needing access on
/// this phone, a source with no phone permission does not, and a row the
/// library already held keeps its state.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_placed_health_source_needs_access_on_this_phone() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    for kind in [FfiSourceKind::AppleHealth, FfiSourceKind::HealthConnect] {
        super::place(db, &placed(kind, true)).unwrap();
        assert!(needs_access(db, kind), "{}", kind.as_str());
    }
    super::place(db, &placed(FfiSourceKind::Garmin, true)).unwrap();
    assert!(!needs_access(db, FfiSourceKind::Garmin));

    add(db, FfiSourceKind::Phone, None, None, 10).unwrap();
    super::place(db, &placed(FfiSourceKind::Phone, true)).unwrap();
    assert!(!needs_access(db, FfiSourceKind::Phone));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_health_source_placed_by_a_restore_needs_no_access() {
    let engine = PersistentEngine::in_memory().expect("engine");
    super::place(&engine.db, &placed(FfiSourceKind::AppleHealth, false)).unwrap();
    assert!(!needs_access(&engine.db, FfiSourceKind::AppleHealth));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_source_connected_here_before_the_restore_keeps_its_access() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::HealthConnect, None, None, 10).unwrap();
    super::place(db, &placed(FfiSourceKind::HealthConnect, true)).unwrap();
    assert!(!needs_access(db, FfiSourceKind::HealthConnect));
}

/// Expected behaviour: granting access runs the connect path, which adds the
/// source again, and that clears the state; removing the source clears it too.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn connecting_or_removing_a_health_source_clears_the_need_for_access() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    for kind in [FfiSourceKind::AppleHealth, FfiSourceKind::HealthConnect] {
        super::place(db, &placed(kind, true)).unwrap();
        add(db, kind, None, None, 200).unwrap();
        assert!(!needs_access(db, kind), "granted {}", kind.as_str());

        super::place(db, &placed(kind, true)).unwrap();
        assert!(
            !needs_access(db, kind),
            "a row already here is not placed again"
        );
    }
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    super::place(db, &placed(FfiSourceKind::AppleHealth, true)).unwrap();
    remove(db, FfiSourceKind::AppleHealth, 300).unwrap();
    assert!(!needs_access(db, FfiSourceKind::AppleHealth));
}

fn state_in(db: &Connection) -> super::FfiLibraryState {
    library_state_in(db, &list(db).unwrap()).unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_with_only_a_garmin_success_answers_that_time_and_is_settled() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();
    assert!(!state_in(db).settled);
    assert_eq!(state_in(db).last_success_at, None);

    stamp_success(db, FfiSourceKind::Garmin, 500).unwrap();

    let state = state_in(db);
    assert_eq!(state.last_success_at, Some(500.0));
    assert!(state.settled);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_connected_sources_answer_the_newer_success() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();
    stamp_success(db, FfiSourceKind::Intervals, 900).unwrap();
    stamp_success(db, FfiSourceKind::Garmin, 500).unwrap();

    assert_eq!(state_in(db).last_success_at, Some(900.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_removed_sources_success_is_not_counted() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();
    stamp_success(db, FfiSourceKind::Intervals, 900).unwrap();
    stamp_success(db, FfiSourceKind::Garmin, 500).unwrap();
    remove(db, FfiSourceKind::Intervals, 1000).unwrap();

    assert_eq!(state_in(db).last_success_at, Some(500.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn files_alone_are_settled_once_the_library_holds_a_ride() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    assert!(!state_in(db).settled);

    store_ride(db, "a1");

    let state = state_in(db);
    assert!(state.settled);
    assert_eq!(state.last_success_at, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_does_not_settle_a_library_whose_read_source_has_not_answered() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();
    store_ride(db, "a1");

    assert!(!state_in(db).settled);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_intervals_row_with_no_success_takes_the_older_stamps_time() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    db.execute(
        "INSERT INTO settings (key, value) VALUES (?1, '2026-03-04T22:05:00Z')",
        [crate::persistence::settings_keys::SYNC_LAST_SUCCESS_AT],
    )
    .unwrap();

    let state = state_in(db);

    assert_eq!(state.last_success_at, Some(1_772_661_900.0));
    assert!(state.settled);
}
