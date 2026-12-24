use super::{GpsPoint, PersistentEngine, RangeCoverage, pooled};

#[test]
fn test_census_coverage_pooled_owed_and_fetched() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let census = crate::net::types::ActivityCensusEntry {
        id: "a1".into(),
        start_date_local: Some("2025-01-15T12:00:00".into()),
        created: None,
        icu_sync_date: Some("v1".into()),
        has_latlng: false,
        has_series: false,
    };
    engine
        .record_activity_census("athlete", &[census])
        .expect("census");
    for athlete in ["athlete", "other"] {
        assert_eq!(
            pooled::window_is_covered(&engine.db, athlete, "2025-01-01", "2025-01-31"),
            engine.window_is_covered(athlete, "2025-01-01", "2025-01-31")
        );
        assert_eq!(
            pooled::range_coverage(&engine.db, athlete, "2025-01-01", "2025-01-31"),
            engine.range_coverage(athlete, "2025-01-01", "2025-01-31")
        );
        assert_eq!(
            pooled::library_coverage(&engine.db, athlete),
            engine.library_coverage(athlete)
        );
    }
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[("a1".into(), 1_736_940_000, "{}".into())],
            &["a1".into()],
            vec![crate::ActivityMetrics {
                activity_id: "a1".into(),
                date: 1_736_940_000,
                ..Default::default()
            }],
        )
        .expect("body and census version");
    assert!(pooled::window_is_covered(
        &engine.db,
        "athlete",
        "2025-01-01",
        "2025-01-31"
    ));
    assert_eq!(
        pooled::range_coverage(&engine.db, "athlete", "2025-01-01", "2025-01-31"),
        RangeCoverage::Loaded
    );
    assert_eq!(pooled::library_coverage(&engine.db, "athlete").fetched, 1);
}

#[test]
fn test_activity_reads_pooled_populated() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let points = vec![GpsPoint::new(46.0, 7.0), GpsPoint::new(46.001, 7.001)];
    engine
        .add_activity("a1".into(), points, "Ride".into())
        .expect("track");
    engine
        .upsert_activity_bodies(&[
            ("a1".into(), 100, "{\"id\":\"a1\"}".into()),
            ("a2".into(), 200, "{\"id\":\"a2\"}".into()),
        ])
        .expect("bodies");

    assert_eq!(
        pooled::activity_body(&engine.db, "a1")
            .expect("read")
            .as_deref(),
        Some("{\"id\":\"a1\"}")
    );
    assert_eq!(
        pooled::gps_track(&engine.db, "a1").map(|track| track.len()),
        Some(2)
    );
    assert_eq!(
        pooled::activity_bodies(&engine.db, 0, 200).expect("bodies"),
        vec!["{\"id\":\"a2\"}", "{\"id\":\"a1\"}"]
    );

    for id in ["a1", "missing"] {
        assert_eq!(
            pooled::activity_body(&engine.db, id).expect("read"),
            engine.get_activity_body(id)
        );
        assert_eq!(
            format!("{:?}", pooled::gps_track(&engine.db, id)),
            format!("{:?}", engine.get_gps_track(id))
        );
    }
    for (oldest, newest) in [(0, 200), (100, 100), (201, 300)] {
        assert_eq!(
            pooled::activity_bodies(&engine.db, oldest, newest).expect("pooled bodies"),
            engine
                .get_activity_bodies(oldest, newest)
                .expect("engine bodies")
        );
    }
}

/// Scenario: a screen reads one stored body while another connection holds the
/// database locked past the reader's wait.
///
/// Expected behaviour: the read fails as a read, so the caller can try again,
/// and is never answered as "nothing stored", which a detail screen takes as
/// a download to wait for that nobody started.
#[test]
fn a_body_read_that_fails_is_an_error_and_not_an_absent_body() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("locked.db");
    let writer = rusqlite::Connection::open(&path).expect("writer");
    writer
        .execute_batch(
            "CREATE TABLE activity_bodies (activity_id TEXT PRIMARY KEY, date INTEGER, raw TEXT, raw_crc INTEGER);
             INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('a1', 100, '{\"name\":\"Hill loop\"}');",
        )
        .expect("one stored body");
    let reader = rusqlite::Connection::open(&path).expect("reader");
    reader
        .busy_timeout(std::time::Duration::ZERO)
        .expect("no wait");
    assert_eq!(
        pooled::activity_body(&reader, "a1").expect("an open database reads"),
        Some("{\"name\":\"Hill loop\"}".to_string())
    );

    writer.execute_batch("BEGIN EXCLUSIVE").expect("lock");
    assert!(
        pooled::activity_body(&reader, "a1").is_err(),
        "a locked read must fail, not answer that nothing is stored"
    );
    assert!(pooled::activity_record(&reader, "a1").is_err());
    writer.execute_batch("COMMIT").expect("unlock");

    assert_eq!(
        pooled::activity_body(&reader, "missing").expect("an absent row is not a failure"),
        None
    );
    assert_eq!(
        pooled::activity_record(&reader, "a1")
            .expect("reads again once the lock is gone")
            .and_then(|record| record.name),
        Some("Hill loop".to_string())
    );
}

/// The wall-clock seconds at `hour` on `day`, as `activity_bodies.date` keeps them.
fn wall_seconds(day: &str, hour: u32) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .expect("a day")
        .and_hms_opt(hour, 0, 0)
        .expect("an hour")
        .and_utc()
        .timestamp()
}

/// The seven days from `monday`, both ends inclusive, in wall-clock seconds.
fn week_from(monday: &str) -> (i64, i64) {
    let start = wall_seconds(monday, 0);
    (start, start + 7 * 86_400 - 1)
}

/// A library fed only by Garmin: the Garmin source is connected with no account
/// and no intervals.icu account is held, so the library's identity is
/// `garmin:` and its census is empty.
fn garmin_only_library() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Garmin,
        Some(crate::persistence::library_sources::FfiSourceScheme::PersonalKey),
        None,
        1,
    )
    .expect("the Garmin source");
    engine
}

/// Keep one Garmin backfill checkpoint, as the pull writes it.
fn set_garmin_checkpoint(engine: &PersistentEngine, key: &str, value: &str) {
    crate::persistence::library_sources::cursor_set(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Garmin,
        key,
        value,
        1,
    )
    .expect("the checkpoint");
}

/// Scenario: a Garmin-only library whose history backfill has finished, with a
/// stored ride in each of two weeks and none in a third. The stored bodies have
/// no Garmin source row, so a period must count every stored body and not only
/// those a Garmin source holds.
///
/// Expected behaviour: a week the finished backfill has listed is loaded where
/// a body sits in it and empty where none does. A week with no ride is empty,
/// not not fetched, so the weekly comparison can show the change.
#[test]
fn a_finished_garmin_backfill_judges_each_week_it_holds() {
    let mut engine = garmin_only_library();
    set_garmin_checkpoint(&engine, crate::net::garmin::pull::BACKFILL_DONE, "1");
    engine
        .upsert_activity_bodies(&[
            (
                "last-week".into(),
                wall_seconds("2026-12-16", 10),
                "{}".into(),
            ),
            (
                "this-week".into(),
                wall_seconds("2026-12-23", 10),
                "{}".into(),
            ),
        ])
        .expect("bodies");

    let (last_start, last_end) = week_from("2026-12-14");
    let (this_start, this_end) = week_from("2026-12-21");
    let (empty_start, empty_end) = week_from("2026-12-07");
    assert_eq!(
        pooled::period_coverage(&engine.db, last_start, last_end),
        RangeCoverage::Loaded
    );
    assert_eq!(
        pooled::period_coverage(&engine.db, this_start, this_end),
        RangeCoverage::Loaded
    );
    assert_eq!(
        pooled::period_coverage(&engine.db, empty_start, empty_end),
        RangeCoverage::Empty
    );
}

/// Scenario: a Garmin-only library whose history backfill is still running, its
/// cursor on 2026-12-10, with one ride in the week of 2026-12-14.
///
/// Expected behaviour: a period whose first day lies before the cursor is not
/// fetched, even one that holds no ride. From the cursor on, a period is judged
/// by what it holds: loaded with a ride, empty without one.
#[test]
fn an_unfinished_garmin_backfill_leaves_the_weeks_before_its_cursor_not_fetched() {
    let mut engine = garmin_only_library();
    set_garmin_checkpoint(&engine, crate::net::garmin::pull::CURSOR, "2026-12-10");
    engine
        .upsert_activity_bodies(&[("ride".into(), wall_seconds("2026-12-16", 10), "{}".into())])
        .expect("body");

    let (before_start, before_end) = week_from("2026-12-07");
    let (held_start, held_end) = week_from("2026-12-14");
    let (after_start, after_end) = week_from("2026-12-21");
    assert_eq!(
        pooled::period_coverage(&engine.db, before_start, before_end),
        RangeCoverage::NotFetched
    );
    assert_eq!(
        pooled::period_coverage(&engine.db, held_start, held_end),
        RangeCoverage::Loaded
    );
    assert_eq!(
        pooled::period_coverage(&engine.db, after_start, after_end),
        RangeCoverage::Empty
    );
}

#[test]
fn metrics_for_ids_answers_every_id_across_the_chunk_boundary() {
    use crate::persistence::activities::pooled as activities;

    let mut engine = PersistentEngine::in_memory().expect("engine");
    let ids: Vec<String> = (0..501).map(|i| format!("m{i:03}")).collect();
    let track: Vec<GpsPoint> = (0..20)
        .map(|i| GpsPoint {
            latitude: 46.0 + i as f64 * 0.0001,
            longitude: 7.0,
            elevation: None,
        })
        .collect();
    let batch = ids
        .iter()
        .map(|id| (id.clone(), track.clone(), "Ride".to_string()))
        .collect();
    engine.add_activities_batch(batch).expect("activities");
    engine
        .set_activity_metrics(
            ids.iter()
                .enumerate()
                .map(|(i, id)| crate::ActivityMetrics {
                    activity_id: id.clone(),
                    name: id.clone(),
                    moving_time: i as u32 + 1,
                    sport_type: "Ride".into(),
                    ..Default::default()
                })
                .collect(),
        )
        .expect("metrics");

    let mut wanted = ids.clone();
    wanted.push("absent".into());
    let rows = activities::metrics_for_ids(&engine.db, &wanted);

    assert_eq!(rows.len(), 501);
    assert!(!rows.contains_key("absent"));
    assert_eq!(rows["m000"].moving_time, 1);
    assert_eq!(rows["m500"].moving_time, 501);
    assert_eq!(
        activities::metrics_of(&engine.db, "m250").map(|m| m.moving_time),
        Some(251)
    );
    assert!(activities::metrics_for_ids(&engine.db, &[]).is_empty());
}
