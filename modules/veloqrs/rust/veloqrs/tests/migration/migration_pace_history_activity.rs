//! Scenario: a library holding critical speed snapshots for runs and swims is
//! opened by the build that keeps the activity that moved each snapshot. The
//! library reached that state from a fresh install and from each release in the
//! field.
//!
//! Expected behaviour: every snapshot is kept with every value it held, and
//! none names an activity, since none was stored with what attributes it.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const SCRIPT: &str =
    include_str!("../../src/migrations/m20261220_010308_pace_history_activity.sql");

const SNAPSHOTS: &str = r#"
DELETE FROM pace_history;
INSERT INTO pace_history (date, sport_type, critical_speed, d_prime, r2, window_days)
VALUES (1775001600, 'Run', 3.71, 182.5, 0.991, 42),
       (1775088000, 'Run', 3.78, 190.0, 0.993, 42),
       (1775088000, 'Swim', 1.21, NULL, NULL, 42);
"#;

fn snapshot_rows(conn: &Connection) -> Vec<Vec<String>> {
    let columns: Vec<String> = columns_of(conn, "pace_history")
        .into_iter()
        .filter(|c| c != "activity_id")
        .collect();
    rows_of(conn, "pace_history", &columns)
}

fn migrate_to_before_attribution(conn: &mut Connection) {
    let upto = version_before(SCRIPT) as usize;
    let prefix: Vec<M> = PersistentEngine::migration_scripts()[..upto]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
    stamp_app_schema_version(conn, upto as u32);
}

fn upgrade_keeps_every_snapshot_unattributed(path: &std::path::Path, from: &str) {
    let seed = Connection::open(path).unwrap();
    seed.execute_batch(SNAPSHOTS).unwrap();
    let before = snapshot_rows(&seed);
    assert_eq!(before.len(), 3, "{from}: the seed holds every snapshot");
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version(), "{from}");
    assert!(
        columns_of(&conn, "pace_history").contains(&"activity_id".to_string()),
        "{from}: the activity column is added"
    );
    assert_eq!(
        snapshot_rows(&conn),
        before,
        "{from}: every snapshot is kept"
    );
    let named: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pace_history WHERE activity_id IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        named, 0,
        "{from}: a snapshot stored before names no activity"
    );
}

#[test]
fn snapshots_are_kept_and_name_no_activity() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, version_before(SCRIPT)));

    upgrade_keeps_every_snapshot_unattributed(&path, "the build before");
}

#[test]
fn each_release_upgrades_with_its_snapshots_kept() {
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
        migrate_to_before_attribution(&mut seed);
        drop(seed);

        upgrade_keeps_every_snapshot_unattributed(&path, release.name);
    }
}
