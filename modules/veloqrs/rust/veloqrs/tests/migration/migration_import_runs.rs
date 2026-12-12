//! Scenario: a library from before imports were kept as runs is opened by this
//! build, once from the schema the first 0.4 release shipped and once from the
//! schema just before the tables arrived with an import's checkpoint still in
//! its settings.
//!
//! Expected behaviour: the upgrade keeps every activity, track and body and
//! creates the three import tables empty, and a checkpoint becomes a stopped
//! run of its collection at the entry it named, with the settings rows gone.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::import_runs::{self, RunState};

const KEPT: [&str; 3] = ["activities", "gps_tracks", "activity_bodies"];
const IMPORT_TABLES: [&str; 3] = ["import_runs", "import_entries", "import_seen"];

fn counts(conn: &Connection) -> Vec<Option<i64>> {
    KEPT.iter().map(|table| row_count(conn, table)).collect()
}

fn open(path: &Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

#[test]
fn an_upgrade_from_the_first_0_4_release_keeps_every_row_and_starts_with_no_runs() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    Connection::open(&path)
        .unwrap()
        .execute_batch(release.library.expect("a library fixture"))
        .unwrap();
    let before = {
        let conn = Connection::open(&path).unwrap();
        for table in IMPORT_TABLES {
            assert!(!tables_at(&conn).contains(&table.to_string()), "{table}");
        }
        counts(&conn)
    };
    assert!(
        before.iter().all(|count| count.is_some_and(|n| n > 0)),
        "the fixture holds rows to keep: {before:?}"
    );

    open(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(counts(&conn), before, "every row is kept");
    for table in IMPORT_TABLES {
        assert_eq!(row_count(&conn, table), Some(0), "{table}");
    }
    assert_eq!(import_runs::latest(&conn).unwrap(), None);
}

#[test]
fn a_checkpoint_in_settings_becomes_a_stopped_run_at_its_entry() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261208_233009_import_runs.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO settings (key, value) VALUES
             ('veloq-import-collection', 'c0ffee'),
             ('veloq-import-next', '7'),
             ('kept-setting', 'yes');",
    )
    .unwrap();
    drop(seed);

    open(&path);

    let conn = Connection::open(&path).unwrap();
    let run = import_runs::latest(&conn)
        .unwrap()
        .expect("the carried run");
    assert_eq!(run.collection_digest.as_deref(), Some("c0ffee"));
    assert_eq!(run.state, RunState::Stopped);
    assert_eq!(run.next_entry, 7);
    let left: Vec<String> = conn
        .prepare("SELECT key FROM settings WHERE key LIKE 'veloq-import-%' OR key = 'kept-setting'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(left, ["kept-setting"], "the checkpoint rows are gone");

    let (id, next) = import_runs::open_run(
        &conn,
        import_runs::Origin::Picker,
        None,
        "c0ffee",
        "/collection",
        1_700_000_000,
    )
    .unwrap();
    assert_eq!((id, next), (run.id, 7), "the same collection goes on there");
}
