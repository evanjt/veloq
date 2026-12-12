//! Scenario: a library holding sleep totals from before the sleep mark is
//! opened by this build.
//!
//! Expected behaviour: every day is kept, a day only a platform could have
//! written reads as the platform's, and a day with load or a body reads as
//! another source's.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn sleep_totals_are_kept_and_platform_days_are_marked() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261210_044316_wellness_sleep_source.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO wellness (date, ctl, sleep_secs, updated_at)
         VALUES ('2026-03-01', 40.0, 27000, 1);
         INSERT INTO wellness (date, sleep_secs, updated_at)
         VALUES ('2026-03-02', 50400, 1);
         INSERT INTO wellness (date, sleep_secs, vitals_source, updated_at)
         VALUES ('2026-03-03', 28000, 'garmin', 1);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let days: Vec<(String, Option<f64>, Option<String>)> = conn
        .prepare("SELECT date, sleep_secs, sleep_source FROM wellness ORDER BY date")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        days,
        [
            ("2026-03-01".to_string(), Some(27000.0), None),
            (
                "2026-03-02".to_string(),
                Some(50400.0),
                Some("platform".to_string())
            ),
            ("2026-03-03".to_string(), Some(28000.0), None),
        ]
    );
}
