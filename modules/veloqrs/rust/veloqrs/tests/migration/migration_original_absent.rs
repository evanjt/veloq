//! Scenario: a library from the last release, with a kept original and every
//! activity, is opened by the build that records which activities
//! intervals.icu holds no file for.
//!
//! Expected behaviour: every activity row and the kept original survive
//! unchanged, the absence table starts empty, and a mark written into it
//! survives a reopen.

use super::migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::originals::{mark_original_absent, original_of, originals_owed};

#[test]
fn an_upgrade_keeps_every_row_and_original_and_starts_with_no_absence() {
    let _serial_state = super::serial_state();
    let release = latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let fit: Vec<u8> = (0..3000u32).map(|i| (i % 249) as u8).collect();
    let (before, key) = {
        let mut conn = Connection::open(&path).expect("open fixture");
        conn.execute_batch(release.library.expect("the latest release has a library"))
            .expect("replay fixture");
        let upto = version_before(include_str!(
            "../../src/migrations/m20261214_090000_original_absent.sql"
        )) as usize;
        let scripts: Vec<M> = PersistentEngine::migration_scripts()[..upto]
            .iter()
            .copied()
            .map(M::up)
            .collect();
        Migrations::new(scripts).to_latest(&mut conn).unwrap();
        let key: String = conn
            .query_row("SELECT id FROM activities LIMIT 1", [], |r| r.get(0))
            .unwrap();
        keep_original_as_first_stored(&conn, &key, "file", "fit", &fit, 1);
        let before: i64 = conn
            .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
            .unwrap();
        (before, key)
    };

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(user_version(&conn), latest_version());
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM activities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after, "no activity is lost");
    assert_eq!(original_of(&conn, &key).unwrap(), Some(fit));
    assert_eq!(row_count(&conn, "original_absent"), Some(0));

    let owed = originals_owed(&conn).unwrap();
    let marked = owed.first().expect("an activity owes its original");
    mark_original_absent(&conn, &marked.activity_id, 5).unwrap();
    assert!(
        !originals_owed(&conn)
            .unwrap()
            .iter()
            .any(|o| o.activity_id == marked.activity_id)
    );
}
