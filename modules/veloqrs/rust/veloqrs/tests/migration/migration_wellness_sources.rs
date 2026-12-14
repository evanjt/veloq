//! Scenario: a development library whose single wellness table holds what
//! several sources wrote, each told apart only by the marks its writer left,
//! is opened by the build that keeps each source in its own table.
//!
//! Expected behaviour: each value lands in the table of the source that wrote
//! it, a day no intervals.icu answer produced gets no intervals.icu row, and
//! the shown day resolves from the split rows once, on the first open.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const DAYS: &str = r#"
INSERT INTO wellness (date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs,
                      sleep_score, soreness, raw, updated_at)
VALUES ('2026-04-01', 50.0, 45.0, 1.0, 60.0, 48.0, 70.0, 27000, 80.0, 2,
        '{"id":"2026-04-01","steps":8000,"sportInfo":[{"type":"Ride","eftp":250}]}', 101);
INSERT INTO wellness (date, ctl, hrv, hrv_method, sleep_secs, sleep_source, updated_at)
VALUES ('2026-04-02', 51.0, 41.0, 'sdnn', 26000, 'platform', 102);
INSERT INTO wellness (date, ctl, atl, ramp_rate, source, raw, updated_at)
VALUES ('2026-04-03', 30.0, 25.0, 2.0, 'veloq',
        '{"sportInfo":[{"type":"Ride","eftp":240,"source":"veloq"}]}', 103);
INSERT INTO wellness (date, raw, updated_at)
VALUES ('2026-04-04', '{"sportInfo":[{"type":"Ride","eftp":245,"source":"veloq"}]}', 104);
INSERT INTO wellness (date, hrv, resting_hr, sleep_secs, sleep_score, vitals_source, raw,
                      updated_at)
VALUES ('2026-04-05', 63.0, 47.0, 27000, 81.0, 'garmin',
        '{"steps":9120,"vo2max":56.0,"bodyFat":14.2}', 105);
INSERT INTO wellness (date, weight, updated_at) VALUES ('2026-04-06', 71.5, 106);
INSERT INTO wellness (date, updated_at) VALUES ('2026-04-07', 107);
INSERT INTO wellness (date, ctl, raw, updated_at)
VALUES ('2026-04-08', 52.0,
        '{"id":"2026-04-08","sportInfo":[{"type":"Run","load":30},{"type":"Ride","eftp":250,"source":"veloq"}]}',
        108);
INSERT INTO wellness (date, ctl, atl, ramp_rate, source, hrv, vitals_source, raw, updated_at)
VALUES ('2026-04-09', 31.0, 26.0, 2.5, 'veloq', 62.0, 'garmin',
        '{"steps":5000,"sportInfo":[{"type":"Ride","eftp":241,"source":"veloq"}]}', 109);
"#;

fn opened() -> (TempDir, Connection) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261214_100000_wellness_sources.sql"
        )),
    );
    seed.execute_batch(DAYS).unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);
    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    (dir, conn)
}

fn strings(conn: &Connection, sql: &str) -> Vec<String> {
    conn.prepare(sql)
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// A served day's load, HRV, sleep, steps and body.
type Served = (
    Option<f64>,
    Option<f64>,
    Option<i64>,
    Option<f64>,
    Option<String>,
);

type Upstream = (
    String,
    String,
    Option<f64>,
    Option<String>,
    Option<f64>,
    Option<i64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
);

#[test]
fn each_marked_value_lands_with_the_source_that_wrote_it() {
    let _serial = super::serial_state();
    let (_dir, conn) = opened();

    assert_eq!(
        strings(&conn, "SELECT date FROM wellness_intervals ORDER BY date"),
        ["2026-04-01", "2026-04-02", "2026-04-07", "2026-04-08"],
        "an eFTP-only day, a fold, a Garmin day and a platform day are not intervals.icu's"
    );
    let served: Served = conn
        .query_row(
            "SELECT ctl, hrv, sleep_secs, steps, raw FROM wellness_intervals
              WHERE date = '2026-04-01'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .unwrap();
    assert_eq!(
        served,
        (
            Some(50.0),
            Some(60.0),
            Some(27000),
            Some(8000.0),
            Some(
                r#"{"id":"2026-04-01","steps":8000,"sportInfo":[{"type":"Ride","eftp":250}]}"#
                    .to_string()
            )
        )
    );
    let platform_day: (Option<f64>, Option<f64>, Option<i64>) = conn
        .query_row(
            "SELECT ctl, hrv, sleep_secs FROM wellness_intervals WHERE date = '2026-04-02'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(
        platform_day,
        (Some(51.0), None, None),
        "a marked HRV and a marked sleep total are the platform's"
    );
    let stripped: String = conn
        .query_row(
            "SELECT raw FROM wellness_intervals WHERE date = '2026-04-08'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let body: serde_json::Value = serde_json::from_str(&stripped).unwrap();
    assert_eq!(
        body,
        serde_json::json!({"id": "2026-04-08", "sportInfo": [{"type": "Run", "load": 30}]}),
        "the served body keeps none of Veloq's entries"
    );

    let upstream: Vec<Upstream> = conn
        .prepare(
            "SELECT date, source, hrv, hrv_method, weight, sleep_secs, steps, vo2max, body_fat
               FROM wellness_upstream ORDER BY date, source",
        )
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
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let row = |date: &str, source: &str| (date.to_string(), source.to_string());
    let keys: Vec<(String, String)> = upstream
        .iter()
        .map(|u| (u.0.clone(), u.1.clone()))
        .collect();
    assert_eq!(
        keys,
        [
            row("2026-04-02", "apple_health"),
            row("2026-04-05", "garmin"),
            row("2026-04-06", "apple_health"),
            row("2026-04-09", "garmin"),
        ]
    );
    assert_eq!(
        (upstream[0].2, upstream[0].3.as_deref(), upstream[0].5),
        (Some(41.0), Some("sdnn"), Some(26000))
    );
    assert_eq!(
        (
            upstream[1].2,
            upstream[1].3.as_deref(),
            upstream[1].6,
            upstream[1].7,
            upstream[1].8
        ),
        (Some(63.0), None, Some(9120.0), Some(56.0), Some(14.2)),
        "Garmin's figures come out of its body, and Garmin names no method"
    );
    assert_eq!(upstream[2].4, Some(71.5), "an unmarked weight-only day");
    assert_eq!((upstream[3].2, upstream[3].6), (Some(62.0), Some(5000.0)));

    let computed: Vec<(String, Option<f64>, Option<f64>)> = conn
        .prepare("SELECT date, ctl, eftp FROM wellness_computed ORDER BY date")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        computed,
        [
            ("2026-04-03".to_string(), Some(30.0), Some(240.0)),
            ("2026-04-04".to_string(), None, Some(245.0)),
            ("2026-04-08".to_string(), None, Some(250.0)),
            ("2026-04-09".to_string(), Some(31.0), Some(241.0)),
        ]
    );
}

#[test]
fn the_shown_days_resolve_from_the_split_rows_on_the_first_open() {
    let _serial = super::serial_state();
    let (_dir, conn) = opened();

    assert_eq!(
        strings(&conn, "SELECT date FROM wellness ORDER BY date").len(),
        9,
        "every day is still shown"
    );
    let shown = |date: &str, columns: &str| -> Vec<Option<String>> {
        conn.query_row(
            &format!("SELECT {columns} FROM wellness WHERE date = ?1"),
            [date],
            |r| {
                (0..columns.split(',').count())
                    .map(|i| {
                        r.get::<_, rusqlite::types::Value>(i).map(|v| match v {
                            rusqlite::types::Value::Null => None,
                            rusqlite::types::Value::Text(t) => Some(t),
                            other => Some(format!("{other:?}")),
                        })
                    })
                    .collect()
            },
        )
        .unwrap()
    };
    let text = |v: &str| Some(v.to_string());

    assert_eq!(
        shown("2026-04-02", "hrv_from, hrv_method, sleep_from, load_from"),
        [
            text("apple_health"),
            text("sdnn"),
            text("apple_health"),
            text("intervals"),
        ]
    );
    assert_eq!(
        shown("2026-04-05", "hrv_from, steps_from, raw"),
        [text("garmin"), text("garmin"), None],
        "Garmin's figures are not a served body"
    );
    assert_eq!(
        shown("2026-04-09", "source, load_from, eftp_from"),
        [text("veloq"), text("veloq"), text("veloq")]
    );
    let eftp_only = shown("2026-04-04", "raw, eftp_from");
    assert!(
        eftp_only[0]
            .as_deref()
            .is_some_and(|raw| raw.contains("\"source\":\"veloq\"")),
        "Veloq's eFTP still shows in the day's body: {eftp_only:?}"
    );
    assert_eq!(eftp_only[1], text("veloq"));
    let pending: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM schema_info WHERE key = 'wellness_resolve_pending'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(pending, 0, "the resolve is still owed after the first open");
}
