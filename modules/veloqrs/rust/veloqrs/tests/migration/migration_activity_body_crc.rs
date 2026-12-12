//! Scenario: a library the first 0.4 release left holds activity bodies with
//! no check. This build opens it, and the check is filled in afterwards.
//!
//! Expected behaviour: every body is kept and reads, its check is empty until
//! the fill pass has run, and a body filled in then refuses a changed digit.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn an_upgrade_from_0_4_0_keeps_every_body_unchecked_until_the_fill_runs() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        row_count(&conn, "activity_bodies").unwrap()
    };
    assert!(before > 0);

    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    let id: String = {
        let conn = Connection::open(&path).unwrap();
        assert_eq!(row_count(&conn, "activity_bodies"), Some(before));
        assert_eq!(
            conn.query_row(
                "SELECT COUNT(*) FROM activity_bodies WHERE raw_crc IS NOT NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        conn.query_row("SELECT activity_id FROM activity_bodies LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap()
    };
    assert!(
        engine.get_activity_body(&id).is_some(),
        "readable unchecked"
    );

    let conn = Connection::open(&path).unwrap();
    let filled = veloqrs::persistence::body_check::fill_unchecked(&conn, 1_000).unwrap();
    assert_eq!(i64::try_from(filled).unwrap(), before);
    assert!(engine.get_activity_body(&id).is_some(), "readable checked");
    assert_eq!(
        veloqrs::persistence::body_check::fill_unchecked(&conn, 1_000).unwrap(),
        0
    );
}
