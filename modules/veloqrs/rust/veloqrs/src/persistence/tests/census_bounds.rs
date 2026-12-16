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

/// Scenario: the census pull carries the whole history on every sync, and
/// almost none of it has changed since the last one.
///
/// Expected behaviour: a row is written only when what upstream says about it
/// moved, so an identical pull writes nothing, and a pull that changes one
/// entry and drops another writes exactly those two rows.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_rewrites_only_what_changed() {
    fn total_changes(engine: &PersistentEngine) -> i64 {
        engine
            .db
            .query_row("SELECT total_changes()", [], |row| row.get(0))
            .unwrap()
    }
    fn census_ids(engine: &PersistentEngine) -> Vec<String> {
        let mut stmt = engine
            .db
            .prepare("SELECT intervals_id FROM activity_census WHERE athlete_id = 'i1' ORDER BY intervals_id")
            .unwrap();
        stmt.query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    let mut engine = PersistentEngine::in_memory().unwrap();
    let entries: Vec<crate::net::types::ActivityCensusEntry> = (0..500)
        .map(|n| crate::net::types::ActivityCensusEntry {
            id: format!("i{n:04}"),
            start_date_local: Some(format!("2024-01-{:02}T07:00:00", n % 28 + 1)),
            created: Some("2024-02-01T00:00:00Z".into()),
            icu_sync_date: Some("2024-02-01T00:00:00Z".into()),
            has_latlng: n % 2 == 0,
            has_series: n % 3 == 0,
        })
        .collect();
    engine.record_activity_census("i1", &entries).unwrap();
    engine
        .record_activity_census("other", &entries[..3])
        .unwrap();

    let before = total_changes(&engine);
    engine.record_activity_census("i1", &entries).unwrap();
    assert_eq!(
        total_changes(&engine) - before,
        0,
        "an identical census writes nothing"
    );

    let mut changed = entries.clone();
    changed[7].icu_sync_date = Some("2024-03-01T00:00:00Z".into());
    let dropped = changed.remove(11);
    let before = total_changes(&engine);
    engine.record_activity_census("i1", &changed).unwrap();
    assert_eq!(
        total_changes(&engine) - before,
        2,
        "one edit and one departure"
    );

    let ids = census_ids(&engine);
    assert_eq!(ids.len(), 499);
    assert!(
        !ids.contains(&dropped.id),
        "a departed activity leaves the census"
    );
    let sync_date: Option<String> = engine
        .db
        .query_row(
            "SELECT icu_sync_date FROM activity_census WHERE athlete_id = 'i1' AND intervals_id = ?1",
            params![changed[7].id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(sync_date.as_deref(), Some("2024-03-01T00:00:00Z"));
    let others: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_census WHERE athlete_id = 'other'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        others, 3,
        "another athlete's census is not this pull's to prune"
    );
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

/// Scenario: a file import and a health session were linked into a synced row,
/// then the athlete deleted the ride on intervals.icu.
///
/// Expected behaviour: the census drops only intervals.icu's claim. The row,
/// its original and the health holder stay, the intervals.icu holder is
/// gone, and a second census, a derived clear and the stream backfill queue
/// leave the survivor alone.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_releases_only_the_intervals_claim_of_a_shared_ride() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    insert_synced_row(&engine, "i123");
    crate::persistence::originals::keep_original(
        &engine.db,
        "i123",
        crate::persistence::SourceKind::Files,
        "fit",
        b"fit",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::record(
        &engine.db,
        "i123",
        crate::persistence::SourceKind::HealthConnect,
        "",
        "hs-1",
        1,
    )
    .unwrap();
    let census = ["i_other".to_string()];

    let removed = engine.reconcile_against_census(&census, "2025-01-02");
    assert!(removed.is_empty(), "the ride is not removed: {removed:?}");

    for (what, sql) in [
        ("row", "SELECT COUNT(*) FROM activities WHERE id = ?1"),
        (
            "original",
            "SELECT COUNT(*) FROM ride_originals WHERE activity_id = ?1",
        ),
        (
            "health holder",
            "SELECT COUNT(*) FROM ride_sources WHERE activity_id = ?1 AND kind = 'health_connect'",
        ),
    ] {
        assert_eq!(count(&engine, sql, "i123"), 1, "{what} survives");
    }
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM ride_sources
             WHERE activity_id = ?1 AND kind = 'intervals' AND gone_at IS NULL",
            "i123"
        ),
        0,
        "intervals.icu holder has left"
    );

    assert!(
        engine
            .reconcile_against_census(&census, "2025-01-02")
            .is_empty()
    );
    assert_eq!(engine.census_candidates("2025-01-02"), Vec::new());
    engine.clear_derived().unwrap();
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM activities WHERE id = ?1",
            "i123"
        ),
        1
    );
    assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 0);
}

/// Scenario: a trackless ride keyed by the server's id holds a file original.
///
/// Expected behaviour: the body-only arm spares it the same way, and a second
/// census does not take it by its key shape.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_releases_the_claim_of_a_shared_body_only_ride() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .store_activity_detail_body("i321", 1_735_689_600, r#"{"id":"i321"}"#)
        .unwrap();
    crate::persistence::originals::keep_original(
        &engine.db,
        "i321",
        crate::persistence::SourceKind::Files,
        "fit",
        b"fit",
        1,
    )
    .unwrap();
    let census = ["i_other".to_string()];

    for _ in 0..2 {
        assert!(
            engine
                .reconcile_against_census(&census, "2025-01-02")
                .is_empty()
        );
        assert_eq!(
            count(
                &engine,
                "SELECT COUNT(*) FROM activity_bodies WHERE activity_id = ?1",
                "i321"
            ),
            1
        );
        assert_eq!(
            count(
                &engine,
                "SELECT COUNT(*) FROM ride_originals WHERE activity_id = ?1",
                "i321"
            ),
            1
        );
    }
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

/// Scenario: a tracked recording, a trackless one and a third no upload has
/// named. The first two carry the intervals.icu id their upload answered with,
/// held in `ride_sources` and nowhere else, and the tracked one then loses its
/// track.
///
/// Expected behaviour: the census compares each linked ride under its server id
/// whether or not a track row remains, and never compares the unlinked one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_census_names_a_linked_ride_by_the_id_held_in_ride_sources() {
    use crate::persistence::ride_sources::link_intervals;
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
             VALUES ('local-tracked', 'Ride', 0, 0, 0, 0)",
            [],
        )
        .unwrap();
    for key in ["local-tracked", "local-trackless", "local-unsent"] {
        engine
            .upsert_activity_bodies(&[(key.into(), 1_700_000_000, "{}".into())])
            .unwrap();
    }
    link_intervals(&engine.db, "local-tracked", "i11", 0).unwrap();
    link_intervals(&engine.db, "local-trackless", "i12", 0).unwrap();
    let sorted = |engine: &PersistentEngine| {
        let mut named = engine.census_candidates("2099-01-01");
        named.sort();
        named
    };
    let expected = vec![
        ("local-tracked".to_string(), "i11".to_string()),
        ("local-trackless".to_string(), "i12".to_string()),
    ];

    assert_eq!(sorted(&engine), expected);

    engine.withdraw_track("local-tracked").unwrap();

    assert_eq!(sorted(&engine), expected);
}

fn holder_gone_at(engine: &PersistentEngine, id: &str) -> Option<Option<i64>> {
    engine
        .db
        .query_row(
            "SELECT gone_at FROM ride_sources WHERE activity_id = ?1 AND kind = 'intervals'",
            params![id],
            |row| row.get(0),
        )
        .ok()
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

/// Scenario: a ride keyed by the server's id is held by a health session
/// alone, its intervals.icu holder having left, and the census names nothing
/// of it.
///
/// Expected behaviour: the ride is not a candidate, the census changes
/// nothing on a second call, and the departed holder is still on record.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_leaves_a_ride_whose_intervals_holder_already_left() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    insert_synced_row(&engine, "i7");
    crate::persistence::ride_sources::record(
        &engine.db,
        "i7",
        crate::persistence::SourceKind::HealthConnect,
        "",
        "hs-7",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::depart(
        &engine.db,
        crate::persistence::SourceKind::Intervals,
        "a1",
        "i7",
        5,
    )
    .unwrap();
    let census = ["i_other".to_string()];

    for _ in 0..2 {
        assert_eq!(engine.census_candidates("2025-01-02"), Vec::new());
        assert!(
            engine
                .reconcile_against_census(&census, "2025-01-02")
                .is_empty()
        );
        assert_eq!(holder_gone_at(&engine, "i7"), Some(Some(5)));
    }
}

/// Scenario: a health session stored under its own key is later linked to an
/// intervals.icu page, then that page leaves the census.
///
/// Expected behaviour: the row stays, and the intervals.icu holder is stamped
/// gone rather than deleted, so the ride is no longer one the server names.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_stamps_the_intervals_holder_of_a_linked_health_session() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES ('src-health-connect-9', 'Ride', 0, 0, 0, 0, unixepoch('2025-01-01'))",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::link_intervals(&engine.db, "src-health-connect-9", "i9", 0)
        .unwrap();
    crate::persistence::ride_sources::record(
        &engine.db,
        "src-health-connect-9",
        crate::persistence::SourceKind::HealthConnect,
        "",
        "hs-9",
        1,
    )
    .unwrap();
    let census = ["i_other".to_string()];

    for _ in 0..2 {
        assert!(
            engine
                .reconcile_against_census(&census, "2025-01-02")
                .is_empty()
        );
        assert_eq!(
            count(
                &engine,
                "SELECT COUNT(*) FROM activities WHERE id = ?1",
                "src-health-connect-9"
            ),
            1
        );
        assert!(
            matches!(
                holder_gone_at(&engine, "src-health-connect-9"),
                Some(Some(_))
            ),
            "the intervals.icu holder is stamped gone"
        );
        assert_eq!(engine.census_candidates("2025-01-02"), Vec::new());
    }
}

/// Scenario: a ride is held under one intervals.icu account while another is
/// signed in.
///
/// Expected behaviour: the other account's census says nothing about it, so
/// it is not a candidate and a reconcile keeps it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_census_ignores_a_ride_held_under_another_account() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    connect_intervals(&engine, "a1");
    insert_synced_row(&engine, "i5");
    connect_intervals(&engine, "a2");

    assert_eq!(engine.census_candidates("2025-01-02"), Vec::new());
    assert!(
        engine
            .reconcile_against_census(&["i_other".to_string()], "2025-01-02")
            .is_empty()
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM activities WHERE id = ?1",
            "i5"
        ),
        1
    );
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
