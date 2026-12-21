//! Scenario: a library holds an intervals.icu account and a Garmin key, and
//! the athlete removes one and later adds it back.
//!
//! Expected behaviour: removing a source disables its row and stamps it, the
//! other source stays connected, no activity either brought is touched, and
//! adding it back is the same row connected again.

use super::{
    FfiSourceAdd, FfiSourceKind, FfiSourceScheme, add, cursor_delete, cursor_get, cursor_set, get,
    is_enabled, list, remove, remove_source, stamp_error, stamp_success,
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
