//! Scenario: a library holding the wellness days a Garmin key and a health
//! platform gave, and Garmin's wellness walk finished, is opened by the build
//! that keeps each source's answer with its day. The library reached that
//! state from a fresh install and from each release in the field.
//!
//! Expected behaviour: every source row is kept with every value it held and
//! no answer, and Garmin's wellness walk starts again so its days are stored
//! once more with what Garmin answered. Every other checkpoint stays.

use super::migration_support;

use migration_support::*;
use rusqlite::{Connection, params};
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261219_125441_wellness_upstream_answer.sql");

const WELLNESS_CHECKPOINTS: [&str; 3] = [
    "veloq-garmin-wellness-cursor",
    "veloq-garmin-wellness-empty-years",
    "veloq-garmin-wellness-done",
];

const SOURCE_DAYS: &str = r#"
INSERT INTO wellness_upstream (date, source, hrv, hrv_method, resting_hr, weight, sleep_secs,
                               sleep_score, steps, vo2max, body_fat, updated_at)
VALUES ('2026-04-01', 'garmin', 63.0, NULL, 47.0, 71.5, 27000, 81.0, 9120.0, 56.0, 14.2, 101),
       ('2026-04-02', 'garmin', NULL, NULL, 48.0, NULL, NULL, NULL, 1200.0, NULL, NULL, 102),
       ('2026-04-02', 'health_connect', 41.0, 'sdnn', 50.0, 70.9, 26000, NULL, NULL, NULL,
        NULL, 103);
INSERT OR REPLACE INTO library_sources (kind, enabled, added_at, cursor_json)
VALUES ('garmin', 1, 100, json_object(
            'veloq-garmin-backfill-cursor', '2024-01-01',
            'veloq-garmin-pull-watermark', '2026-04-02',
            'veloq-garmin-wellness-cursor', '2021-04-02',
            'veloq-garmin-wellness-empty-years', '2',
            'veloq-garmin-wellness-done', '1'));
"#;

/// Every source row over the columns it had before the upgrade.
fn source_rows(conn: &Connection) -> Vec<Vec<String>> {
    let columns: Vec<String> = columns_of(conn, "wellness_upstream")
        .into_iter()
        .filter(|c| c != "raw")
        .collect();
    rows_of(conn, "wellness_upstream", &columns)
}

fn garmin_checkpoint(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT json_extract(cursor_json, ?1) FROM library_sources WHERE kind = 'garmin'",
        params![format!("$.\"{key}\"")],
        |r| r.get(0),
    )
    .unwrap()
}

/// Apply the chain up to the migration this test names, from whatever
/// version the file is at, as the build before it would have left it.
fn migrate_to_before_answer(conn: &mut Connection) {
    let upto = version_before(SCRIPT) as usize;
    let prefix: Vec<M> = PersistentEngine::migration_scripts()[..upto]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
    stamp_app_schema_version(conn, upto as u32);
}

fn upgrade_keeps_rows_and_restarts_the_walk(path: &std::path::Path, from: &str) {
    let seed = Connection::open(path).unwrap();
    seed.execute_batch(SOURCE_DAYS).unwrap();
    let before = source_rows(&seed);
    assert_eq!(before.len(), 3, "{from}: the seed holds every source row");
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    assert!(
        columns_of(&conn, "wellness_upstream").contains(&"raw".to_string()),
        "{from}: the answer column is added"
    );
    assert_eq!(
        source_rows(&conn),
        before,
        "{from}: every source row is kept"
    );
    let answers: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM wellness_upstream WHERE raw IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(answers, 0, "{from}: a row stored before holds no answer");
    for key in WELLNESS_CHECKPOINTS {
        assert_eq!(
            garmin_checkpoint(&conn, key),
            None,
            "{from}: {key} is cleared"
        );
    }
    assert_eq!(
        garmin_checkpoint(&conn, "veloq-garmin-backfill-cursor").as_deref(),
        Some("2024-01-01"),
        "{from}: the rides' backfill keeps its place"
    );
    assert_eq!(
        garmin_checkpoint(&conn, "veloq-garmin-pull-watermark").as_deref(),
        Some("2026-04-02"),
        "{from}: the rides' watermark keeps its place"
    );
}

#[test]
fn source_rows_are_kept_and_garmins_wellness_walk_starts_again() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version_before(SCRIPT)));

    upgrade_keeps_rows_and_restarts_the_walk(&path, "the build before");
}

#[test]
fn each_release_upgrades_with_its_source_rows_kept() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let mut seed = match release.library {
            Some(library) => {
                let conn = Connection::open(&path).unwrap();
                replay_library(&conn, library);
                conn
            }
            None => seed_at_version(&path, release.user_version),
        };
        assert_eq!(
            user_version(&seed),
            release.user_version,
            "{}",
            release.name
        );
        migrate_to_before_answer(&mut seed);
        drop(seed);

        upgrade_keeps_rows_and_restarts_the_walk(&path, release.name);
    }
}
