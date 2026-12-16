//! Scenario: a library holding wellness days from before HRV carried its
//! method is opened by this build.
//!
//! Expected behaviour: every day is kept as it was. An intervals.icu HRV reads
//! as RMSSD, and a Garmin HRV as one of unknown method.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

type WellnessDay = (String, Option<f64>, Option<f64>, Option<String>);

#[test]
fn wellness_days_are_kept_with_the_method_their_source_implies() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261209_082005_wellness_hrv_method.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO wellness (date, ctl, hrv, resting_hr, weight, sleep_secs, updated_at)
         VALUES ('2026-03-01', 40.0, 52.5, 48.0, 71.0, 27000, 1),
                ('2026-03-02', 41.0, NULL, NULL, NULL, NULL, 1);
         INSERT INTO wellness (date, hrv, vitals_source, updated_at)
         VALUES ('2026-03-03', 61.0, 'garmin', 1);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let days: Vec<WellnessDay> = conn
        .prepare("SELECT date, ctl, hrv, hrv_method FROM wellness ORDER BY date")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        days,
        [
            (
                "2026-03-01".to_string(),
                Some(40.0),
                Some(52.5),
                Some("rmssd".to_string())
            ),
            ("2026-03-02".to_string(), Some(41.0), None, None),
            ("2026-03-03".to_string(), None, Some(61.0), None),
        ]
    );
}
