//! Scenario: a library holds an intervals.icu account and a Garmin key, and
//! the athlete removes one and later adds it back.
//!
//! Expected behaviour: removing a source disables its row and stamps it, the
//! other source stays connected, no activity either brought is touched, and
//! adding it back is the same row connected again.

use super::{
    FfiSourceKind, FfiSourceScheme, add, cursor_delete, cursor_get, cursor_set, get, is_enabled,
    list, remove, stamp_error, stamp_success,
};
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

    assert!(
        add(
            db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::ApiKey),
            None,
            300
        )
        .unwrap()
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

    assert!(!add(db, FfiSourceKind::Files, None, None, 200).unwrap());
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

    assert!(
        add(
            db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("i4242"),
            200
        )
        .unwrap()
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
fn an_imported_file_and_a_recorded_ride_connect_their_sources_as_they_are_stored() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    store_ride(db, "i1");
    assert!(
        list(db).unwrap().is_empty(),
        "a synced ride connects nothing"
    );

    store_ride(db, "src-file-0123456789abcdef");
    store_ride(db, "local-ab12");

    assert!(is_enabled(db, FfiSourceKind::Files).unwrap());
    assert!(is_enabled(db, FfiSourceKind::Phone).unwrap());

    remove(db, FfiSourceKind::Files, 100).unwrap();
    store_ride(db, "src-file-fedcba9876543210");
    let files = get(db, FfiSourceKind::Files).unwrap().unwrap();
    assert!(
        files.enabled,
        "a later import connects the files source again"
    );
    assert_eq!(files.removed_at, None);
}

#[test]
fn a_file_linked_into_a_synced_ride_connects_the_files_source() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    store_ride(db, "i1");

    crate::persistence::ride_sources::record(
        db,
        "i1",
        crate::persistence::ride_sources::FILE,
        "c0ffee",
        100,
    )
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
    assert!(crate::persistence::ride_sources::holds(&engine.db, "intervals", "i77").unwrap());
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
    stamp_error(db, FfiSourceKind::Intervals, "unreachable").unwrap();
    let failed = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(failed.last_success_at, Some(200.0));
    assert_eq!(failed.last_error.as_deref(), Some("unreachable"));

    stamp_success(db, FfiSourceKind::Intervals, 300).unwrap();
    let healed = get(db, FfiSourceKind::Intervals).unwrap().unwrap();
    assert_eq!(healed.last_success_at, Some(300.0));
    assert_eq!(healed.last_error, None);
}

#[test]
fn a_stamp_for_a_source_the_library_lacks_writes_nothing() {
    let engine = PersistentEngine::in_memory().expect("engine");

    stamp_success(&engine.db, FfiSourceKind::Garmin, 1).unwrap();
    stamp_error(&engine.db, FfiSourceKind::Garmin, "x").unwrap();

    assert!(list(&engine.db).unwrap().is_empty());
}

#[test]
fn a_health_platform_source_connects_under_its_own_word_with_no_scheme() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    assert!(add(db, FfiSourceKind::HealthConnect, None, None, 100).unwrap());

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
    assert!(add(db, FfiSourceKind::AppleHealth, None, None, 100).unwrap());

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
fn a_library_with_only_files_enabled_has_no_wellness_source() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    let source = super::wellness_source(db).unwrap();
    assert!(!source.available);
    assert_eq!(source.kind, None);
}

#[test]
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
