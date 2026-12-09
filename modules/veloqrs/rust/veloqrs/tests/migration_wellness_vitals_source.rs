//! Scenario: a library the 0.4.0 release wrote, holding intervals.icu wellness
//! days, is opened by this build.
//!
//! Expected behaviour: every wellness day is kept with every figure and body
//! it held, each reads as intervals.icu's with no vitals source named, and no
//! other row of any table is lost.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// The 0.4.0 release, at schema 79.
fn release_040() -> &'static Release {
    RELEASES
        .iter()
        .find(|release| release.user_version == 79)
        .expect("the 0.4.0 release")
}

fn row_counts(conn: &Connection) -> BTreeMap<String, i64> {
    tables_at(conn)
        .into_iter()
        .map(|table| {
            let count = row_count(conn, &table).expect("count");
            (table, count)
        })
        .collect()
}

const DAYS: &str = "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs,
                           sleep_score, soreness, raw
                      FROM wellness ORDER BY date";

type Day = (
    String,
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<i64>,
    Option<f64>,
    Option<i64>,
    Option<String>,
);

fn days(conn: &Connection) -> Vec<Day> {
    conn.prepare(DAYS)
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
                r.get(9)?,
                r.get(10)?,
            ))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn a_released_library_keeps_every_wellness_day_with_no_vitals_source() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let (before_days, before_counts) = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release_040().library.expect("a library fixture"))
            .unwrap();
        assert_eq!(user_version(&conn), 79);
        conn.execute_batch(
            "INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight,
                                   sleep_secs, sleep_score, soreness, raw)
             VALUES ('2026-10-01', 55.5, 61.0, 2.5, 48.0, 51.0, 72.4, 26100, 78.0, 2,
                     '{\"id\":\"2026-10-01\",\"steps\":8000}'),
                    ('2026-10-02', 56.0, 58.0, 2.0, NULL, 50.0, NULL, NULL, NULL, NULL, NULL),
                    ('2026-10-03', NULL, NULL, NULL, 52.5, NULL, NULL, 28800, 85.0, NULL,
                     '{\"id\":\"2026-10-03\"}');",
        )
        .unwrap();
        (days(&conn), row_counts(&conn))
    };

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(days(&conn), before_days);
    let named: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM wellness WHERE vitals_source IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(named, 0, "every day kept reads as intervals.icu's");
    let after = row_counts(&conn);
    for (table, count) in &before_counts {
        assert!(
            after.get(table).is_some_and(|kept| kept >= count),
            "{table} lost rows: {count} before, {:?} after",
            after.get(table)
        );
    }
}
