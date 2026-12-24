use super::*;

#[test]
fn test_reconcile_keeps_activities_after_census_newest() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    for (id, date) in [("i_old", "2025-01-01"), ("i_future", "2025-01-03")] {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?1, 'Ride', 0, 0, 0, 0, unixepoch(?2))",
                params![id, date],
            )
            .unwrap();
        crate::persistence::ride_sources::link_intervals(&engine.db, id, id, 0).unwrap();
    }

    let removed = engine.reconcile_against_census(&["i_present".to_string()], "2025-01-02");
    assert_eq!(removed, vec!["i_old".to_string()]);
    assert!(
        engine
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM activities WHERE id = 'i_future')",
                [],
                |row| row.get::<_, bool>(0),
            )
            .unwrap()
    );
}

#[test]
fn test_reconcile_uses_body_date_when_track_metadata_has_no_date() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
         VALUES ('i_future', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::link_intervals(&engine.db, "i_future", "i_future", 0)
        .unwrap();
    engine
        .upsert_activity_bodies(&[(
            "i_future".into(),
            chrono::NaiveDate::from_ymd_opt(2025, 1, 3)
                .unwrap()
                .and_hms_opt(8, 0, 0)
                .unwrap()
                .and_utc()
                .timestamp(),
            "{}".into(),
        )])
        .unwrap();

    let removed = engine.reconcile_against_census(&["i_present".to_string()], "2025-01-02");
    assert!(removed.is_empty());
}

fn insert_synced_row(engine: &PersistentEngine, id: &str) {
    connect_intervals(engine, "a1");
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, unixepoch('2025-01-01'))",
            params![id],
        )
        .unwrap();
    crate::persistence::ride_sources::link_intervals(&engine.db, id, id, 0).unwrap();
}

fn count(engine: &PersistentEngine, sql: &str, id: &str) -> i64 {
    engine
        .db
        .query_row(sql, params![id], |row| row.get(0))
        .unwrap()
}

/// Scenario: a phone recording was uploaded, then deleted on intervals.icu.
///
/// Expected behaviour: the recording stays and no longer claims an upload.
#[test]
fn test_census_keeps_an_uploaded_phone_recording() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    engine
        .store_activity_detail_body("local-ab12", 1_735_689_600, r#"{"id":"local-ab12"}"#)
        .unwrap();
    assert!(engine.record_upload("local-ab12", "i900").unwrap());
    crate::persistence::ride_sources::record(
        &engine.db,
        "local-ab12",
        crate::persistence::SourceKind::Phone,
        "",
        "ab12",
        1,
    )
    .unwrap();

    let removed = engine.reconcile_against_census(&["i_other".to_string()], "2025-01-02");

    assert!(removed.is_empty(), "{removed:?}");
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM activity_bodies WHERE activity_id = ?1",
            "local-ab12"
        ),
        1
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM ride_sources
             WHERE activity_id = ?1 AND kind = 'intervals' AND gone_at IS NULL",
            "local-ab12"
        ),
        0
    );
}

/// Control: a ride only intervals.icu holds is still removed when it leaves.
#[test]
fn test_census_still_removes_a_ride_only_intervals_holds() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    insert_synced_row(&engine, "i456");

    let removed = engine.reconcile_against_census(&["i_other".to_string()], "2025-01-02");

    assert_eq!(removed, vec!["i456".to_string()]);
}

/// A census that drops a ride announces its id, so the pictures and the saved
/// camera drawn for it are dropped too. The ride the census still names is not
/// announced.
#[test]
fn a_census_removal_announces_the_activity_that_went() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    insert_synced_row(&engine, "i_gone");
    insert_synced_row(&engine, "i_kept");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let removed = engine.reconcile_against_census(&["i_kept".to_string()], "2025-01-02");
    let events = recorder.events();
    set_observer(None);

    assert_eq!(removed, vec!["i_gone".to_string()]);
    assert!(
        events.contains(&"activities_removed:i_gone:true".to_string()),
        "a removed ride must be announced as gone: {events:?}"
    );
    assert!(
        !events.iter().any(|e| e.contains("i_kept")),
        "a ride the census names must not be announced: {events:?}"
    );
}

/// Withdrawing a track keeps the ride, so the announcement says the activity
/// stayed and a saved camera for it is not forgotten.
#[test]
fn a_withdrawn_track_announces_that_the_activity_stayed() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().unwrap();
    insert_synced_row(&engine, "i_track");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    engine.withdraw_track("i_track").unwrap();
    let events = recorder.events();
    set_observer(None);

    assert!(
        events.contains(&"activities_removed:i_track:false".to_string()),
        "a withdrawn track must be announced as kept: {events:?}"
    );
}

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

/// Scenario: a ride under a key no source minted is stored by the generic
/// path, with intervals.icu connected.
///
/// Expected behaviour: intervals.icu holds none of it, so it has no link, is
/// no census candidate and sits in no queue that asks intervals.icu.
#[test]
fn a_ride_stored_by_the_generic_path_is_not_linked_to_intervals() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    let line: Vec<tracematch::GpsPoint> = (0..8)
        .map(|i| tracematch::GpsPoint::new(46.2 + f64::from(i) * 0.001, 7.35))
        .collect();

    engine
        .add_activity("xq-1".into(), line, "Ride".into())
        .unwrap();

    let holders = crate::persistence::ride_sources::holders_of(&engine.db, "xq-1").unwrap();
    assert!(holders.is_empty(), "no source holds it");
    assert_eq!(engine.census_candidates("2099-01-01"), Vec::new());
    assert!(
        !engine
            .activities_missing_streams(3)
            .unwrap()
            .iter()
            .any(|gap| gap.activity_id == "xq-1")
    );
    assert!(
        !engine
            .activities_missing_interval_bodies()
            .unwrap()
            .contains(&"xq-1".to_string())
    );
}

fn departure_markers(engine: &PersistentEngine) -> Vec<String> {
    let prefix = crate::persistence::settings_keys::CURVE_DEPARTED_PREFIX;
    let mut stmt = engine
        .db
        .prepare("SELECT key FROM settings WHERE key LIKE ?1 || '%' ORDER BY key")
        .unwrap();
    stmt.query_map(params![prefix], |row| row.get::<_, String>(0))
        .unwrap()
        .map(|key| key.unwrap()[prefix.len()..].to_string())
        .collect()
}

/// Scenario: two kept departures are stamped, and one of them is back upstream.
/// Expected behaviour: only the returned one loses its marker, so it is
/// stamped again when it next leaves, and the one still gone keeps its own.
#[test]
fn a_returned_departure_loses_its_marker_and_a_gone_one_keeps_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    for id in ["gone", "returned"] {
        engine
            .db
            .execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1 || ?2, '1', 0)",
                params![crate::persistence::settings_keys::CURVE_DEPARTED_PREFIX, id],
            )
            .unwrap();
    }
    assert_eq!(departure_markers(&engine), ["gone", "returned"]);

    engine.forget_returned_departures(&["gone".to_string()]);

    assert_eq!(departure_markers(&engine), ["gone"]);
}

/// Expected behaviour: forcing a recomputation marks both the groups and the
/// sections stale, and a second call while they are stale leaves the groups
/// epoch where it was.
#[test]
fn marking_for_recomputation_makes_groups_and_sections_stale_once() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.set_groups_dirty(false);
    engine.sections_dirty = false;

    engine.mark_for_recomputation();

    assert!(engine.groups_dirty);
    assert!(engine.sections_dirty);
    let epoch = engine.groups_dirty_epoch;
    engine.mark_for_recomputation();
    assert_eq!(engine.groups_dirty_epoch, epoch);
}
