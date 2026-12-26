//! Scenario: a library holds an intervals.icu account and a Garmin key, and
//! the athlete removes one and later adds it back.
//!
//! Expected behaviour: removing a source disables its row and stamps it, the
//! other source stays connected, no activity either brought is touched, and
//! adding it back is the same row connected again.

use super::{
    FfiSourceAdd, FfiSourceKind, FfiSourceScheme, add, connect_account, cursor_delete, cursor_get,
    cursor_set, get, is_enabled, list, name_blank_account, remove, remove_source, stamp_error,
    stamp_success, unmatched_overlap,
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
fn a_file_wellness_day_gives_a_library_wellness_and_an_empty_file_source_does_not() {
    use crate::persistence::wellness_store::{UpstreamDay, write_file_days};

    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    assert!(!super::wellness_source(db).unwrap().available);

    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    assert!(
        !super::wellness_source(db).unwrap().available,
        "a connected files source with no wellness day shows no wellness"
    );

    write_file_days(
        db,
        &[UpstreamDay {
            date: "2026-03-01".to_string(),
            steps: Some(8000.0),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
    let files = super::wellness_source(db).unwrap();
    assert!(files.available, "a held files wellness day is served");
    assert_eq!(files.kind, Some(FfiSourceKind::Files));
    assert!(!files.self_report, "files carry no self-report");
}

#[test]
fn served_fitness_days_outlive_their_source_and_other_wellness_does_not_count() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    assert!(!super::wellness_source(db).unwrap().fitness_held);

    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("i4242"),
        100,
    )
    .unwrap();
    db.execute(
        "INSERT INTO wellness_intervals (date, steps, updated_at) VALUES ('2025-03-03', 8000, 1)",
        [],
    )
    .unwrap();
    assert!(
        !super::wellness_source(db).unwrap().fitness_held,
        "a day with no served ctl or atl holds no fitness"
    );

    db.execute(
        "INSERT INTO wellness_intervals (date, ctl, atl, updated_at) VALUES ('2025-03-04', 55.0, 61.0, 1)",
        [],
    )
    .unwrap();
    remove(db, FfiSourceKind::Intervals, 200).unwrap();
    assert!(
        super::wellness_source(db).unwrap().fitness_held,
        "removing the source leaves its served fitness days held"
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

/// A Garmin row naming `account` (or none) with a finished backfill and a ride.
fn garmin_library_with_checkpoints(account: Option<&str>) -> PersistentEngine {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        account,
        100,
    )
    .unwrap();
    store_ride(db, "g1");
    record(
        db,
        "g1",
        FfiSourceKind::Garmin,
        account.unwrap_or(""),
        "g1",
        100,
    )
    .unwrap();
    cursor_set(db, FfiSourceKind::Garmin, "backfill-done", "1", 100).unwrap();
    cursor_set(db, FfiSourceKind::Garmin, "watermark", "2026-12-01", 100).unwrap();
    engine
}

#[test]
fn connecting_a_key_of_another_garmin_account_clears_the_checkpoints_and_departs_the_first_account()
{
    let engine = garmin_library_with_checkpoints(Some("a1"));
    let db = &engine.db;

    let answer = connect_account(
        db,
        FfiSourceKind::Garmin,
        FfiSourceScheme::PersonalKey,
        Some("a2"),
        200,
    )
    .unwrap();

    assert_eq!(
        answer,
        FfiSourceAdd::Replaced {
            previous_account: "a1".to_string(),
            rides_kept: 1
        }
    );
    let source = get(db, FfiSourceKind::Garmin).unwrap().unwrap();
    assert_eq!(source.account_ref.as_deref(), Some("a2"));
    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "backfill-done").unwrap(),
        None
    );
    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "watermark").unwrap(),
        None
    );
    assert_eq!(holder_of(db, "g1"), ("a1".to_string(), Some(200), false));
}

#[test]
fn connecting_the_same_garmin_account_again_keeps_its_checkpoints() {
    let engine = garmin_library_with_checkpoints(Some("a1"));
    let db = &engine.db;
    remove(db, FfiSourceKind::Garmin, 150).unwrap();

    connect_account(
        db,
        FfiSourceKind::Garmin,
        FfiSourceScheme::PersonalKey,
        Some("a1"),
        200,
    )
    .unwrap();

    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "watermark")
            .unwrap()
            .as_deref(),
        Some("2026-12-01")
    );
    assert_eq!(holder_of(db, "g1"), ("a1".to_string(), None, true));
}

#[test]
fn a_garmin_row_with_no_account_loses_its_checkpoints_when_a_key_names_one() {
    let engine = garmin_library_with_checkpoints(None);
    let db = &engine.db;
    remove(db, FfiSourceKind::Garmin, 150).unwrap();

    connect_account(
        db,
        FfiSourceKind::Garmin,
        FfiSourceScheme::PersonalKey,
        Some("a2"),
        200,
    )
    .unwrap();

    let source = get(db, FfiSourceKind::Garmin).unwrap().unwrap();
    assert_eq!(source.account_ref.as_deref(), Some("a2"));
    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "watermark").unwrap(),
        None
    );
    assert_eq!(activities(db), 1);
}

#[test]
fn a_garmin_row_with_no_account_loses_its_checkpoints_when_the_key_names_none() {
    let engine = garmin_library_with_checkpoints(None);
    let db = &engine.db;
    remove(db, FfiSourceKind::Garmin, 150).unwrap();

    connect_account(
        db,
        FfiSourceKind::Garmin,
        FfiSourceScheme::PersonalKey,
        None,
        200,
    )
    .unwrap();

    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "watermark").unwrap(),
        None
    );
}

#[test]
fn connecting_another_account_leaves_the_first_accounts_wellness_unheld() {
    use crate::persistence::wellness::{WellnessRow, pooled::dates_between};

    let mut engine = library_with_first_account();
    let row = |date: &str| WellnessRow {
        date: date.to_string(),
        ctl: Some(50.0),
        atl: Some(55.0),
        ramp_rate: None,
        hrv: None,
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: None,
    };
    engine
        .upsert_wellness(&[row("2025-03-01"), row("2025-03-02")])
        .unwrap();
    assert_eq!(
        dates_between(&engine.db, "2025-03-01", "2025-03-31")
            .unwrap()
            .len(),
        2
    );

    connect_intervals(&engine.db, "a2", 200);

    assert!(
        dates_between(&engine.db, "2025-03-01", "2025-03-31")
            .unwrap()
            .is_empty(),
        "the first account's days are not days the connected one served"
    );
    let kept: i64 = engine
        .db
        .query_row("SELECT count(*) FROM wellness_intervals", [], |r| r.get(0))
        .unwrap();
    assert_eq!(kept, 2, "nothing is deleted");

    engine.upsert_wellness(&[row("2025-03-02")]).unwrap();
    assert_eq!(
        dates_between(&engine.db, "2025-03-01", "2025-03-31").unwrap(),
        vec!["2025-03-02".to_string()],
        "a day the new account serves is held again"
    );
}

/// Scenario: the first intervals.icu account served two days, one of which a
/// Garmin key also holds, and the athlete connects another account before it
/// has served either.
///
/// Expected behaviour: connecting resolves the departed days at once. The day
/// Garmin holds shows Garmin's figure above the departed row's, the figures
/// only the departed account has stay, and neither label names intervals.icu,
/// since that source is the second account's now.
#[test]
fn connecting_another_account_resolves_its_predecessors_days_below_every_source() {
    use crate::persistence::wellness::WellnessRow;
    use crate::persistence::wellness_resolve::Source;
    use crate::persistence::wellness_store::{UpstreamDay, write_upstream_days};

    let mut engine = library_with_first_account();
    let day = |date: &str, hrv: f64, ctl: f64| WellnessRow {
        date: date.to_string(),
        ctl: Some(ctl),
        atl: Some(ctl - 10.0),
        ramp_rate: None,
        hrv: Some(hrv),
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: None,
    };
    engine
        .upsert_wellness(&[day("2025-03-01", 40.0, 60.0), day("2025-03-02", 41.0, 61.0)])
        .unwrap();
    write_upstream_days(
        &engine.db,
        Source::GARMIN,
        &[UpstreamDay {
            date: "2025-03-01".to_string(),
            hrv: Some(55.0),
            ..UpstreamDay::default()
        }],
    )
    .unwrap();
    let shown = |date: &str| -> (Option<f64>, Option<String>, Option<f64>, Option<String>) {
        engine
            .db
            .query_row(
                "SELECT hrv, hrv_from, ctl, load_from FROM wellness WHERE date = ?1",
                [date],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
    };
    assert_eq!(
        shown("2025-03-01"),
        (
            Some(40.0),
            Some("intervals".into()),
            Some(60.0),
            Some("intervals".into())
        ),
        "the connected account's own row leads while it is the connected one"
    );

    connect_intervals(&engine.db, "a2", 200);

    assert_eq!(
        shown("2025-03-01"),
        (Some(55.0), Some("garmin".into()), Some(60.0), None),
        "Garmin's figure leads and the departed load stays, named for no source"
    );
    assert_eq!(
        shown("2025-03-02"),
        (Some(41.0), None, Some(61.0), None),
        "a day only the first account holds keeps its figures and names no source"
    );
}

/// A library whose intervals.icu body gives FTP 250 and weight 70 kg, whose
/// file gave FTP 270 on a later day, and whose wellness holds 72 kg.
fn library_with_a_stale_intervals_body_and_newer_figures() -> PersistentEngine {
    use crate::persistence::fitness::sport_settings::{ThresholdField, record_source_threshold};
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    engine
        .set_athlete_profile(r#"{"id":"a1","name":"Old Name","weight":70.0}"#)
        .unwrap();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"ftp":250}]"#)
        .unwrap();
    record_source_threshold(
        db,
        FfiSourceKind::Files,
        "Ride",
        ThresholdField::Ftp,
        270.0,
        1_700_000_000,
    )
    .unwrap();
    db.execute(
        "INSERT INTO wellness (date, weight) VALUES ('2026-01-10', 72.0)",
        [],
    )
    .unwrap();
    engine
}

#[test]
fn a_removed_intervals_source_answers_after_every_connected_source_and_the_wellness_days() {
    use crate::persistence::fitness::sport_settings::thresholds_for;
    let engine = library_with_a_stale_intervals_body_and_newer_figures();
    let db = &engine.db;
    let when = 1_790_000_000;

    let connected = thresholds_for(db, "Ride", when);
    assert_eq!(connected.ftp.map(|f| f.value), Some(250.0));
    // The resolved wellness day is read before the connected source's own figure.
    assert_eq!(connected.weight_kg.map(|f| f.value), Some(72.0));

    remove_source(db, FfiSourceKind::Intervals, 200).unwrap();

    let removed = thresholds_for(db, "Ride", when);
    assert_eq!(removed.ftp.map(|f| f.value), Some(270.0));
    assert_eq!(removed.weight_kg.map(|f| f.value), Some(72.0));

    add(
        db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("a1"),
        300,
    )
    .unwrap();
    let back = thresholds_for(db, "Ride", when);
    assert_eq!(back.ftp.map(|f| f.value), Some(250.0));
    assert_eq!(back.weight_kg.map(|f| f.value), Some(72.0));
}

#[test]
fn a_removed_intervals_source_still_answers_what_nothing_else_gives() {
    use crate::persistence::fitness::sport_settings::thresholds_for;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    engine
        .set_athlete_profile(r#"{"id":"a1","weight":70.0}"#)
        .unwrap();
    engine
        .set_sport_settings(r#"[{"types":["Ride"],"ftp":250}]"#)
        .unwrap();

    remove_source(db, FfiSourceKind::Intervals, 200).unwrap();

    let held = thresholds_for(db, "Ride", 1_790_000_000);
    assert_eq!(held.ftp.map(|f| f.value), Some(250.0));
    assert_eq!(held.weight_kg.map(|f| f.value), Some(70.0));
}

#[test]
fn a_removed_intervals_source_names_the_athlete_after_a_connected_source_does() {
    use crate::persistence::profile::profile_fields;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    engine
        .set_athlete_profile(r#"{"id":"a1","name":"Old Name"}"#)
        .unwrap();
    db.execute(
        "INSERT INTO profile_values (source, field, value, seen_at)
         VALUES ('garmin', 'name', 'New Name', 150)",
        [],
    )
    .unwrap();
    let name = |db: &Connection| {
        profile_fields(db)
            .into_iter()
            .find(|entry| entry.field == crate::persistence::profile::FfiProfileField::Name)
            .and_then(|entry| entry.value)
    };
    assert_eq!(name(db).as_deref(), Some("Old Name"));

    remove_source(db, FfiSourceKind::Intervals, 200).unwrap();

    assert_eq!(name(db).as_deref(), Some("New Name"));
}

/// Scenario: wellness comes from Garmin alone, and the Garmin key is removed.
///
/// Expected behaviour: the choice is cleared and every day resolves again, so
/// a day only intervals.icu holds shows intervals.icu's figure.
#[test]
fn removing_the_only_chosen_wellness_source_clears_the_choice_and_resolves_every_day() {
    use crate::persistence::wellness_order::{connectors, set_connectors};
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();
    db.execute(
        "INSERT INTO wellness_intervals (date, steps, updated_at) VALUES ('2025-03-04', 8000, 1)",
        [],
    )
    .unwrap();
    set_connectors(
        db,
        &[FfiSourceKind::Intervals, FfiSourceKind::Garmin],
        Some(FfiSourceKind::Garmin),
    )
    .unwrap();
    let steps = || -> Option<f64> {
        db.query_row(
            "SELECT steps FROM wellness WHERE date = '2025-03-04'",
            [],
            |r| r.get(0),
        )
        .ok()
        .flatten()
    };
    assert_eq!(steps(), None);

    remove_source(db, FfiSourceKind::Garmin, 200).unwrap();

    assert_eq!(steps(), Some(8000.0));
    assert_eq!(connectors(db).unwrap().exclusive, None);
    let held: i64 = db
        .query_row(
            "SELECT count(*) FROM settings WHERE key = '__wellness_exclusive'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(held, 0);
}

/// One ride of each fate: held by intervals.icu, by Garmin alone, recorded on
/// the phone, and by an imported file alone.
fn library_with_one_ride_of_each_fate() -> PersistentEngine {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    connect_intervals(db, "a1", 100);
    add(
        db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        None,
        100,
    )
    .unwrap();
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    add(db, FfiSourceKind::Phone, None, None, 100).unwrap();
    for id in ["i1", "g1", "p1", "f1"] {
        store_ride(db, id);
        db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
            [id],
        )
        .expect("store body");
    }
    record(db, "i1", FfiSourceKind::Intervals, "a1", "i1", 100).unwrap();
    record(db, "g1", FfiSourceKind::Garmin, "", "g1", 100).unwrap();
    record(db, "p1", FfiSourceKind::Phone, "", "p1", 100).unwrap();
    record(db, "f1", FfiSourceKind::Files, "", "h1", 100).unwrap();
    keep_recording(db, "r1", "p1", "/recordings/r1.fit");
    engine
}

/// A recordings row naming the ride `key`, with `fit_path` as its file.
fn keep_recording(db: &rusqlite::Connection, id: &str, key: &str, fit_path: &str) {
    db.execute(
        "INSERT INTO recordings (id, fit_path, activity_type, name, start_time,
             duration_seconds, distance_meters, created_at, engine_activity_id)
         VALUES (?1, ?3, 'Ride', 'r', 100, 3600, 20000.0, 100, ?2)",
        rusqlite::params![id, key, fit_path],
    )
    .unwrap();
}

#[test]
fn a_phone_ride_whose_recording_is_gone_falls_through_to_its_other_holders() {
    use crate::persistence::ride_sources::record;
    let engine = library_with_one_ride_of_each_fate();
    let db = &engine.db;

    // The recording is deleted: the phone's source row stays, nothing rebuilds it.
    db.execute("DELETE FROM recordings WHERE id = 'r1'", [])
        .unwrap();
    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.recorded, 0, "no recording row, so nothing keeps it");
    assert_eq!(fates.for_good, 2, "the file's ride and this one");

    // A recording row with no FIT path rebuilds nothing either.
    keep_recording(db, "r2", "p1", "");
    assert_eq!(super::ride_fates(db, true).unwrap().recorded, 0);

    // intervals.icu also holds it: it returns, and is named under that heading.
    record(db, "p1", FfiSourceKind::Intervals, "a1", "p1", 100).unwrap();
    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.recorded, 0);
    assert_eq!(fates.returning, 2);
    assert_eq!(fates.for_good, 1);
}

#[test]
fn a_wipe_counts_each_fate_of_a_ride_apart_and_removing_garmin_moves_its_count() {
    let engine = library_with_one_ride_of_each_fate();
    let db = &engine.db;

    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.returning, 1, "intervals.icu");
    assert_eq!(fates.from_garmin, 1, "Garmin");
    assert_eq!(fates.recorded, 1, "recorded here, kept");
    assert_eq!(
        fates.for_good, 1,
        "the file's ride, held by nothing that returns it"
    );
    assert_eq!(fates.imported, 1);

    remove(db, FfiSourceKind::Garmin, 200).unwrap();
    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.from_garmin, 0);
    assert_eq!(
        fates.for_good, 2,
        "the Garmin ride has no connected holder now"
    );
    assert_eq!(fates.returning, 1);
    assert_eq!(fates.recorded, 1);
}

#[test]
fn a_ride_a_connected_garmin_key_holds_is_not_one_no_source_returns() {
    let engine = library_with_one_ride_of_each_fate();
    let db = &engine.db;
    assert_eq!(
        crate::persistence::origin::count_rides_no_source_returns(db).unwrap(),
        2,
        "the recording and the file's ride"
    );

    remove(db, FfiSourceKind::Intervals, 200).unwrap();
    assert_eq!(
        crate::persistence::origin::count_rides_no_source_returns(db).unwrap(),
        3,
        "the intervals.icu ride has no connected holder now"
    );
}

/// Scenario: Health Connect and Apple Health each hold one ride no other
/// source holds, and neither was recorded here.
///
/// Expected behaviour: a wipe counts them as coming back from the health
/// store, never as deleted for good, and the backup screen does not list them
/// as rides no source returns; removing a health source moves its ride to
/// deleted for good and back onto that list.
#[test]
fn a_ride_a_connected_health_store_holds_comes_back_and_is_not_deleted_for_good() {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::HealthConnect, None, None, 100).unwrap();
    add(db, FfiSourceKind::AppleHealth, None, None, 100).unwrap();
    for id in ["h1", "h2"] {
        store_ride(db, id);
        db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
            [id],
        )
        .expect("store body");
    }
    record(db, "h1", FfiSourceKind::HealthConnect, "", "h1", 100).unwrap();
    record(db, "h2", FfiSourceKind::AppleHealth, "", "h2", 100).unwrap();

    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.for_good, 0, "a health store sends both again");
    assert_eq!(fates.from_health_store, 2);
    assert_eq!(
        (fates.returning, fates.from_garmin, fates.recorded),
        (0, 0, 0)
    );
    assert_eq!(
        crate::persistence::origin::count_rides_no_source_returns(db).unwrap(),
        0
    );

    remove(db, FfiSourceKind::HealthConnect, 200).unwrap();
    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.from_health_store, 1);
    assert_eq!(
        fates.for_good, 1,
        "the Health Connect ride has no holder now"
    );
    assert_eq!(
        crate::persistence::origin::count_rides_no_source_returns(db).unwrap(),
        1
    );
}

#[test]
fn an_enabled_intervals_row_with_no_credential_is_failed() {
    use crate::persistence::library::capabilities::{HeldCredentials, apply_credentials};
    use crate::persistence::library_sources::FfiSourceFailure;

    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();

    let mut sources = list(db).unwrap();
    apply_credentials(
        &mut sources,
        HeldCredentials {
            intervals: false,
            garmin: true,
        },
    );
    let state = super::library_state(&sources, true);
    assert_eq!(
        state.failed,
        vec![FfiSourceFailure {
            kind: FfiSourceKind::Intervals,
            reason: FfiSyncErrorReason::Unauthorized,
            last_success_at: None,
        }]
    );

    apply_credentials(
        &mut sources,
        HeldCredentials {
            intervals: true,
            garmin: true,
        },
    );
    assert!(super::library_state(&sources, true).failed.is_empty());
}

#[test]
fn a_failed_source_carries_its_own_last_success_and_not_the_librarys_newest() {
    use crate::persistence::library_sources::FfiSourceFailure;

    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();

    stamp_success(db, FfiSourceKind::Garmin, 100).unwrap();
    stamp_error(db, FfiSourceKind::Garmin, FfiSyncErrorReason::Unauthorized).unwrap();
    stamp_success(db, FfiSourceKind::Intervals, 500).unwrap();

    let state = super::library_state(&list(db).unwrap(), true);
    assert_eq!(
        state.failed,
        vec![FfiSourceFailure {
            kind: FfiSourceKind::Garmin,
            reason: FfiSyncErrorReason::Unauthorized,
            last_success_at: Some(100.0),
        }]
    );
    assert_eq!(state.last_success_at, Some(500.0));
}

#[test]
fn a_failed_source_with_no_success_carries_none_beside_a_healthy_one() {
    use crate::persistence::library_sources::FfiSourceFailure;

    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Intervals, None, Some("i1"), 100).unwrap();
    add(db, FfiSourceKind::Garmin, None, Some("g1"), 100).unwrap();

    stamp_success(db, FfiSourceKind::Intervals, 500).unwrap();
    stamp_error(db, FfiSourceKind::Garmin, FfiSyncErrorReason::Network).unwrap();

    let state = super::library_state(&list(db).unwrap(), true);
    assert_eq!(
        state.failed,
        vec![FfiSourceFailure {
            kind: FfiSourceKind::Garmin,
            reason: FfiSyncErrorReason::Network,
            last_success_at: None,
        }]
    );
}

/// Scenario: intervals.icu and Garmin both hold a ride, and the intervals.icu
/// sign-in is refused while the Garmin key still works.
/// Expected behaviour: the ride falls to Garmin, which sends it again, and a
/// wipe does not count it as lost for good.
#[test]
fn a_ride_two_sources_hold_falls_to_garmin_while_intervals_cannot_answer() {
    use crate::persistence::ride_sources::record;
    let engine = library_with_one_ride_of_each_fate();
    let db = &engine.db;
    record(db, "i1", FfiSourceKind::Garmin, "", "i1", 100).unwrap();

    let fates = super::ride_fates(db, false).unwrap();
    assert_eq!(fates.returning, 0, "intervals.icu answers nothing");
    assert_eq!(fates.from_garmin, 2, "the shared ride and the Garmin one");
    assert_eq!(fates.for_good, 1, "only the file's ride is lost");

    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.returning, 1);
    assert_eq!(fates.from_garmin, 1);
}

/// Scenario: an indoor or strength ride has a body and no GPS track, so no
/// `activities` row, and a file holds it.
/// Expected behaviour: it is counted in the fates and the library state, so
/// the delete confirm does not leave it out.
#[test]
fn a_ride_with_no_track_is_counted_in_the_fates_and_settles_the_library() {
    use crate::persistence::ride_sources::record;
    let engine = PersistentEngine::in_memory().expect("engine");
    let db = &engine.db;
    add(db, FfiSourceKind::Files, None, None, 100).unwrap();
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('b1', 0, '{}')",
        [],
    )
    .unwrap();
    record(db, "b1", FfiSourceKind::Files, "", "h9", 100).unwrap();

    let fates = super::ride_fates(db, true).unwrap();
    assert_eq!(fates.for_good, 1);
    assert_eq!(fates.imported, 1);
    assert!(
        super::library_state_in(db, &list(db).unwrap())
            .unwrap()
            .settled
    );
    assert_eq!(
        crate::persistence::origin::count_rides_no_source_returns(db).unwrap(),
        1
    );
}

/// A planned ride the intervals.icu calendar supplied for one day.
fn store_planned_ride(engine: &mut PersistentEngine) {
    let body = serde_json::json!({
        "id": 7001, "name": "Lantern hill repeats", "category": "WORKOUT",
        "start_date_local": "2026-01-02T00:00:00", "type": "Ride", "moving_time": 840
    });
    engine
        .replace_calendar_events(
            1_767_312_000,
            1_767_312_000 + 86_399,
            &[("7001".to_string(), 1_767_312_000, body.to_string())],
        )
        .unwrap();
}

fn planned_count(db: &Connection) -> usize {
    crate::persistence::calendar::pooled::planned_events(db, 1_767_312_000, 1_767_312_000 + 86_399)
        .unwrap()
        .len()
}

/// Scenario: a library holds an intervals.icu account and a file source, with
/// the account's thresholds and planned ride. The account is removed, added
/// back, and then another account takes the source.
#[test]
fn thresholds_and_planned_rides_follow_the_account_through_remove_add_and_replace() {
    use crate::persistence::fitness::sport_settings::thresholds_for;
    let mut engine = library_with_a_stale_intervals_body_and_newer_figures();
    store_planned_ride(&mut engine);
    let when = 1_790_000_000;
    let ftp = |db: &Connection| thresholds_for(db, "Ride", when).ftp.map(|f| f.value);

    assert_eq!(ftp(&engine.db), Some(250.0));
    assert_eq!(planned_count(&engine.db), 1);

    remove_source(&engine.db, FfiSourceKind::Intervals, 200).unwrap();
    assert_eq!(ftp(&engine.db), Some(270.0), "the file's figure answers");
    assert_eq!(
        planned_count(&engine.db),
        0,
        "a removed calendar is not offered"
    );

    add(
        &engine.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::ApiKey),
        Some("a1"),
        300,
    )
    .unwrap();
    assert_eq!(ftp(&engine.db), Some(250.0));
    assert_eq!(
        planned_count(&engine.db),
        1,
        "the same account shows its plan again"
    );

    connect_intervals(&engine.db, "a2", 400);
    // Nothing is deleted when another account takes the source: its figures and
    // plan stay until the new account's first sync writes over them. The plan
    // is kept and is not offered as the new account's.
    assert_eq!(ftp(&engine.db), Some(250.0));
    assert_eq!(planned_count(&engine.db), 0);
    let kept: i64 = engine
        .db
        .query_row("SELECT count(*) FROM calendar_event_bodies", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(kept, 1);
    assert_eq!(
        departed_of(&engine.db, "7001"),
        Some(400),
        "the plan departs with its account"
    );

    connect_intervals(&engine.db, "a1", 500);
    assert_eq!(
        planned_count(&engine.db),
        1,
        "the first account's plan returns with it"
    );
    assert_eq!(departed_of(&engine.db, "7001"), None);
}

fn departed_of(db: &Connection, event_id: &str) -> Option<i64> {
    db.query_row(
        "SELECT departed_at FROM calendar_event_bodies WHERE event_id = ?1",
        [event_id],
        |row| row.get(0),
    )
    .unwrap()
}

fn account_of_event(db: &Connection, event_id: &str) -> Option<String> {
    db.query_row(
        "SELECT account_ref FROM calendar_event_bodies WHERE event_id = ?1",
        [event_id],
        |row| row.get(0),
    )
    .unwrap()
}

/// Scenario: a library's intervals.icu row names no account when its plan
/// arrives, as an upgraded library's does. A sign-in names a1, then a2 takes
/// the source, then a1 comes back.
/// Expected behaviour: the plan is a1's from the first sign-in, is not offered
/// while a2 holds the source, and is offered again under a1.
#[test]
fn a_plan_stored_with_no_account_is_the_first_named_account_and_departs_with_it() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    add(
        &engine.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        None,
        100,
    )
    .unwrap();
    store_planned_ride(&mut engine);
    assert_eq!(account_of_event(&engine.db, "7001"), None);
    assert_eq!(planned_count(&engine.db), 1);

    connect_intervals(&engine.db, "a1", 200);
    assert_eq!(account_of_event(&engine.db, "7001").as_deref(), Some("a1"));
    assert_eq!(planned_count(&engine.db), 1);

    connect_intervals(&engine.db, "a2", 300);
    assert_eq!(
        planned_count(&engine.db),
        0,
        "the first account's plan is not offered as the second's"
    );
    assert_eq!(departed_of(&engine.db, "7001"), Some(300));
    engine
        .store_calendar_and_refill(Some("a2"), 1_767_312_000, 1_767_312_000 + 86_399, &[])
        .expect("the second account's empty day");
    assert_eq!(
        departed_of(&engine.db, "7001"),
        Some(300),
        "the second account's sync of the same day keeps the first's plan"
    );

    connect_intervals(&engine.db, "a1", 400);
    assert_eq!(planned_count(&engine.db), 1);
    assert_eq!(departed_of(&engine.db, "7001"), None);
}

/// Scenario: a library's row names a1, and a plan arrives with no account, as
/// a restore with no account writes it. Then a2 takes the source.
/// Expected behaviour: the plan was a1's and departs with it.
#[test]
fn a_plan_with_no_account_under_a_named_source_departs_with_that_account() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    connect_intervals(&engine.db, "a1", 100);
    store_planned_ride(&mut engine);
    engine
        .db
        .execute("UPDATE calendar_event_bodies SET account_ref = NULL", [])
        .unwrap();
    assert_eq!(planned_count(&engine.db), 1);

    connect_intervals(&engine.db, "a2", 200);
    assert_eq!(planned_count(&engine.db), 0);
    assert_eq!(account_of_event(&engine.db, "7001").as_deref(), Some("a1"));

    connect_intervals(&engine.db, "a1", 300);
    assert_eq!(planned_count(&engine.db), 1);
}

/// Scenario: a sync for a1 fetches its calendar, a2 connects while the answer
/// is in flight, and then the answer reaches the store.
/// Expected behaviour: the store refuses it, so nothing of a1 lands as a2's.
#[test]
fn an_answer_held_for_one_account_is_refused_once_another_holds_the_source() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    connect_intervals(&engine.db, "a1", 100);
    connect_intervals(&engine.db, "a2", 200);
    let body = serde_json::json!({
        "id": 7002, "name": "Tempo by the canal", "category": "WORKOUT",
        "start_date_local": "2026-01-02T00:00:00", "type": "Run", "moving_time": 2400
    });
    let stored = engine.store_calendar_and_refill(
        Some("a1"),
        1_767_312_000,
        1_767_312_000 + 86_399,
        &[("7002".to_string(), 1_767_312_000, body.to_string())],
    );
    assert!(stored.is_err(), "the other account's answer is refused");
    let held: i64 = engine
        .db
        .query_row("SELECT count(*) FROM calendar_event_bodies", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(held, 0);

    engine
        .store_calendar_and_refill(
            Some("a2"),
            1_767_312_000,
            1_767_312_000 + 86_399,
            &[("7002".to_string(), 1_767_312_000, body.to_string())],
        )
        .expect("the connected account's answer is stored");
    assert_eq!(account_of_event(&engine.db, "7002").as_deref(), Some("a2"));
    assert_eq!(planned_count(&engine.db), 1);
}

/// Scenario: a library that never had a calendar source, and one whose source
/// names no account, each hold a received plan.
/// Expected behaviour: both offer it.
#[test]
fn a_plan_is_offered_with_no_source_row_and_with_a_source_naming_no_account() {
    let mut bare = PersistentEngine::in_memory().expect("engine");
    store_planned_ride(&mut bare);
    assert_eq!(planned_count(&bare.db), 1);

    let mut unnamed = PersistentEngine::in_memory().expect("engine");
    add(
        &unnamed.db,
        FfiSourceKind::Intervals,
        Some(FfiSourceScheme::Oauth),
        None,
        100,
    )
    .unwrap();
    store_planned_ride(&mut unnamed);
    assert_eq!(planned_count(&unnamed.db), 1);
}

/// Scenario: an account's calendar holds last month's workout and next week's,
/// and the source is removed between them.
/// Expected behaviour: last month's stays in the plan, as what was planned
/// then. Next week's is not offered, since nothing updates it.
#[test]
fn a_removed_source_offers_the_days_before_its_removal_and_not_after() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    connect_intervals(&engine.db, "a1", 100);
    let last_month = 1_765_756_800; // 2025-12-15
    let next_week = 1_769_040_000; // 2026-01-22
    let removed_at = 1_768_478_400; // 2026-01-15 12:00 UTC
    let event = |id: u32, day: &str| {
        serde_json::json!({
            "id": id, "name": "Lake loop", "category": "WORKOUT", "type": "Run",
            "start_date_local": format!("{day}T00:00:00"), "moving_time": 1800
        })
        .to_string()
    };
    engine
        .replace_calendar_events(
            last_month,
            next_week + 86_399,
            &[
                ("8101".to_string(), last_month, event(8101, "2025-12-15")),
                ("8102".to_string(), next_week, event(8102, "2026-01-22")),
            ],
        )
        .unwrap();
    remove_source(&engine.db, FfiSourceKind::Intervals, removed_at).unwrap();

    let offered: Vec<String> = crate::persistence::calendar::pooled::planned_events(
        &engine.db,
        last_month,
        next_week + 86_399,
    )
    .unwrap()
    .into_iter()
    .map(|event| event.key)
    .collect();
    assert_eq!(offered, ["8101"]);
}

#[test]
fn a_connected_garmin_row_with_no_account_takes_the_name_of_its_kept_key() {
    let engine = garmin_library_with_checkpoints(None);
    let db = &engine.db;

    assert!(name_blank_account(db, FfiSourceKind::Garmin, Some("a2"), 200).unwrap());

    let source = get(db, FfiSourceKind::Garmin).unwrap().unwrap();
    assert_eq!(source.account_ref.as_deref(), Some("a2"));
    assert!(source.enabled);
    assert_eq!(
        cursor_get(db, FfiSourceKind::Garmin, "watermark").unwrap(),
        None,
        "checkpoints no account vouched for are not kept"
    );
    assert_eq!(activities(db), 1);
}

#[test]
fn naming_from_a_kept_key_leaves_a_named_row_a_removed_row_and_an_unnamed_key_alone() {
    let named = garmin_library_with_checkpoints(Some("a1"));
    assert!(!name_blank_account(&named.db, FfiSourceKind::Garmin, Some("a2"), 200).unwrap());
    let source = get(&named.db, FfiSourceKind::Garmin).unwrap().unwrap();
    assert_eq!(source.account_ref.as_deref(), Some("a1"));
    assert_eq!(
        cursor_get(&named.db, FfiSourceKind::Garmin, "watermark")
            .unwrap()
            .as_deref(),
        Some("2026-12-01")
    );

    let removed = garmin_library_with_checkpoints(None);
    remove(&removed.db, FfiSourceKind::Garmin, 150).unwrap();
    assert!(!name_blank_account(&removed.db, FfiSourceKind::Garmin, Some("a2"), 200).unwrap());
    let source = get(&removed.db, FfiSourceKind::Garmin).unwrap().unwrap();
    assert!(!source.enabled);
    assert_eq!(source.account_ref, None);

    let unnamed = garmin_library_with_checkpoints(None);
    assert!(!name_blank_account(&unnamed.db, FfiSourceKind::Garmin, None, 200).unwrap());
    assert_eq!(
        cursor_get(&unnamed.db, FfiSourceKind::Garmin, "watermark")
            .unwrap()
            .as_deref(),
        Some("2026-12-01")
    );

    let absent = PersistentEngine::in_memory().expect("engine");
    assert!(!name_blank_account(&absent.db, FfiSourceKind::Garmin, Some("a2"), 200).unwrap());
    assert!(get(&absent.db, FfiSourceKind::Garmin).unwrap().is_none());
}

/// One ride on `day` (days since the epoch), held by `kind` under `upstream`.
fn ride_on_day(db: &Connection, id: &str, day: i64, kind: FfiSourceKind, upstream: &str) {
    use crate::persistence::ride_sources::record;
    store_ride(db, id);
    db.execute(
        "INSERT INTO ride_identity (activity_id, start_local) VALUES (?1, ?2)",
        rusqlite::params![id, day * 86_400 + 3_600],
    )
    .expect("identity");
    record(db, id, kind, "a1", upstream, 100).unwrap();
}

fn library_with_both_kinds() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    connect_intervals(&engine.db, "a1", 100);
    add(
        &engine.db,
        FfiSourceKind::Garmin,
        Some(FfiSourceScheme::PersonalKey),
        Some("a1"),
        100,
    )
    .unwrap();
    engine
}

#[test]
fn two_kinds_riding_the_same_days_with_no_shared_ride_read_as_unmatched() {
    let engine = library_with_both_kinds();
    let db = &engine.db;
    for day in 0..6 {
        ride_on_day(
            db,
            &format!("i{day}"),
            day,
            FfiSourceKind::Intervals,
            &format!("x{day}"),
        );
        ride_on_day(
            db,
            &format!("g{day}"),
            day,
            FfiSourceKind::Garmin,
            &format!("y{day}"),
        );
    }

    let overlap = unmatched_overlap(db).unwrap().expect("unmatched");

    assert_eq!(overlap.shared_days, 6);
    assert_eq!(overlap.shared_rides, 0);
}

#[test]
fn two_kinds_holding_the_same_rides_are_matched() {
    use crate::persistence::ride_sources::record;
    let engine = library_with_both_kinds();
    let db = &engine.db;
    for day in 0..6 {
        let id = format!("i{day}");
        ride_on_day(db, &id, day, FfiSourceKind::Intervals, &format!("x{day}"));
        record(
            db,
            &id,
            FfiSourceKind::Garmin,
            "a1",
            &format!("y{day}"),
            100,
        )
        .unwrap();
    }

    assert_eq!(unmatched_overlap(db).unwrap(), None);
}

#[test]
fn kinds_on_different_days_have_no_overlap_to_report() {
    let engine = library_with_both_kinds();
    let db = &engine.db;
    for day in 0..4 {
        ride_on_day(
            db,
            &format!("i{day}"),
            day,
            FfiSourceKind::Intervals,
            &format!("x{day}"),
        );
        ride_on_day(
            db,
            &format!("g{day}"),
            day + 100,
            FfiSourceKind::Garmin,
            &format!("y{day}"),
        );
    }

    assert_eq!(unmatched_overlap(db).unwrap(), None);
}

#[test]
fn a_disconnected_kind_or_a_single_kind_reports_nothing() {
    let engine = library_with_both_kinds();
    let db = &engine.db;
    for day in 0..4 {
        ride_on_day(
            db,
            &format!("i{day}"),
            day,
            FfiSourceKind::Intervals,
            &format!("x{day}"),
        );
        ride_on_day(
            db,
            &format!("g{day}"),
            day,
            FfiSourceKind::Garmin,
            &format!("y{day}"),
        );
    }
    remove(db, FfiSourceKind::Garmin, 200).unwrap();

    assert_eq!(unmatched_overlap(db).unwrap(), None);
    assert_eq!(
        unmatched_overlap(&PersistentEngine::in_memory().unwrap().db).unwrap(),
        None
    );
}

#[test]
fn a_few_unmatched_rides_beside_many_shared_ones_are_not_reported() {
    use crate::persistence::ride_sources::record;
    let engine = library_with_both_kinds();
    let db = &engine.db;
    for day in 0..10 {
        let id = format!("i{day}");
        ride_on_day(db, &id, day, FfiSourceKind::Intervals, "x");
        record(db, &id, FfiSourceKind::Garmin, "a1", "y", 100).unwrap();
    }
    ride_on_day(db, "g-extra", 3, FfiSourceKind::Garmin, "z");

    assert_eq!(unmatched_overlap(db).unwrap(), None);
}
