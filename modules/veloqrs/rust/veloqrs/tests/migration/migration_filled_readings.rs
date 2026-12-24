//! Scenario: a library holding a ride's series opens on the build that names
//! the source of a reading a second recording filled.
//!
//! Expected behaviour: every series row is kept with its bytes, and each reads
//! as the ride's own, naming no source and no lag.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str = include_str!("../../src/migrations/m20261223_015103_filled_readings.sql");

#[test]
fn every_series_is_kept_as_the_rides_own() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let conn = seed_at_version(&path, version_before(SCRIPT));
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('r1', 0, '{}')",
            [],
        )
        .unwrap();
        for (kind, data) in [("heartrate", vec![1_u8, 2, 3]), ("watts", vec![4, 5])] {
            conn.execute(
                "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
                 VALUES ('r1', ?1, ?2, 3)",
                rusqlite::params![kind, data],
            )
            .unwrap();
        }
    }
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open and migrate"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let rows: Vec<(String, Vec<u8>, Option<String>, Option<i64>)> = conn
        .prepare(
            "SELECT kind, data, filled_from, filled_lag FROM activity_streams
             WHERE activity_id = 'r1' ORDER BY kind",
        )
        .unwrap()
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        rows,
        vec![
            ("heartrate".to_string(), vec![1, 2, 3], None, None),
            ("watts".to_string(), vec![4, 5], None, None),
        ]
    );
}
