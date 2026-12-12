//! Scenario: a library from the 0.4.0 release, at schema 79, holds calendar
//! rows that shade each day by its longest session, and one day holds two
//! sessions. The build that shades by the day's total moving time opens it.
//!
//! Expected behaviour: every day row is still present, and each carries the
//! day's total and the level of that total, including the day the release
//! shaded by its longer session alone.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn release_040() -> &'static Release {
    RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 release")
}

fn days(conn: &Connection) -> Vec<(String, i64, i64)> {
    conn.prepare("SELECT date, intensity, activity_count FROM activity_heatmap ORDER BY date")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn a_released_library_keeps_every_day_and_shades_it_by_the_days_total() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch(release_040().library.expect("a library fixture"))
        .unwrap();
    // A second session on the first ride's day, as the release left it: the
    // calendar row shades the day by the longer of the two.
    conn.execute_batch(
        "CREATE TEMP TABLE second AS SELECT * FROM activity_metrics WHERE activity_id = 'lib-ride-1';
         UPDATE second SET activity_id = 'lib-ride-1-evening', date = date + 3600, moving_time = 3000;
         INSERT INTO activity_metrics SELECT * FROM second;
         UPDATE activity_heatmap SET intensity = 1, max_duration = 3000, activity_count = 2
         WHERE date = '2025-10-20';",
    )
    .unwrap();
    let before = days(&conn);
    assert_eq!(before.len(), 4);
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let after: Vec<(String, i64, i64, i64)> = conn
        .prepare(
            "SELECT date, intensity, activity_count, total_duration
             FROM activity_heatmap ORDER BY date",
        )
        .unwrap()
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        after,
        vec![
            ("2025-10-20".to_owned(), 2, 2, 3_240),
            ("2025-10-21".to_owned(), 1, 1, 240),
            ("2025-10-22".to_owned(), 1, 1, 240),
            ("2025-10-23".to_owned(), 1, 1, 240),
        ],
        "every day the release held, each at the level of its total"
    );
}
