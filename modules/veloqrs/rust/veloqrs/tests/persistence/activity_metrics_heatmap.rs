use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::{ActivityMetrics, FfiActivityMetrics, PersistentEngine};

fn metric(id: &str, date: i64, moving_time: u32) -> ActivityMetrics {
    ActivityMetrics {
        activity_id: id.into(),
        name: "Ride".into(),
        date,
        moving_time,
        sport_type: "Ride".into(),
        ..ActivityMetrics::default()
    }
}

/// A calendar day's level, longest session, activity count and total moving
/// time.
fn day(conn: &Connection, date: &str) -> Option<(i64, i64, i64, i64)> {
    conn.query_row(
        "SELECT intensity, max_duration, activity_count, total_duration
         FROM activity_heatmap WHERE date = ?",
        [date],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )
    .ok()
}

#[test]
fn test_metrics_writers_recompute_heatmap_on_rewrite_and_removal() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("metrics.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let conn = Connection::open(&path).unwrap();
    let first = metric("a1", 1_704_067_200, 7_300);
    let second = metric("a2", 1_704_070_800, 3_500);

    engine
        .set_activity_metrics(vec![first.clone(), second])
        .unwrap();
    assert_eq!(day(&conn, "2024-01-01"), Some((4, 7_300, 2, 10_800)));

    engine
        .set_activity_metrics_extended(vec![FfiActivityMetrics::from(first.clone())])
        .unwrap();
    assert_eq!(day(&conn, "2024-01-01"), Some((4, 7_300, 2, 10_800)));

    engine
        .set_activity_metrics(vec![metric("a1", first.date, 2_000)])
        .unwrap();
    assert_eq!(day(&conn, "2024-01-01"), Some((3, 3_500, 2, 5_500)));

    engine
        .set_activity_metrics(vec![metric("a1", 1_704_153_600, 2_000)])
        .unwrap();
    assert_eq!(day(&conn, "2024-01-01"), Some((2, 3_500, 1, 3_500)));
    assert_eq!(day(&conn, "2024-01-02"), Some((1, 2_000, 1, 2_000)));

    engine.remove_activity("a2").unwrap();
    assert_eq!(day(&conn, "2024-01-01"), None);
    engine.remove_activity("a1").unwrap();
    assert_eq!(day(&conn, "2024-01-02"), None);
}

#[test]
fn test_body_upsert_derives_metrics_using_the_local_id_and_power_precedence() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("body.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let raw = r#"{"id":"server-id","name":"Indoor ride","type":"Ride","moving_time":3700,"elapsed_time":3800,"distance":30000,"average_watts":205,"icu_average_watts":212,"icu_ftp":260,"icu_zone_times":[{"secs":10},{"secs":20}]}"#;

    engine
        .upsert_activity_bodies_with_metrics(&[("local-one".into(), 1_704_067_200, raw.into())])
        .unwrap();

    let conn = Connection::open(&path).unwrap();
    let stored: (i64, i64, i64, f64, i64) = conn.query_row(
        "SELECT avg_power, ftp, moving_time, power_z2, date FROM activity_metrics WHERE activity_id = 'local-one'",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
    ).unwrap();
    assert_eq!(stored, (212, 260, 3700, 20.0, 1_704_067_200));
    assert_eq!(day(&conn, "2024-01-01"), Some((2, 3700, 1, 3700)));
    assert!(
        engine
            .upsert_activity_bodies_with_metrics(&[
                ("good".into(), 1, raw.into()),
                ("bad".into(), 1, "{".into())
            ])
            .is_err()
    );
    assert!(engine.get_activity_body("good").is_none());
}
