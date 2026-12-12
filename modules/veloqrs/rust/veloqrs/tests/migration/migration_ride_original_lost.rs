//! Scenario: a library the first 0.4 release left is upgraded through the
//! migrations that keep originals, a ride's file is kept there, and this build
//! opens it.
//!
//! Expected behaviour: every row of the release and the kept original survive
//! the upgrade, the original reads back byte for byte and is not marked lost,
//! and once its body is damaged the first settle marks it and keeps the row.

use super::migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::originals::{
    OriginalState, keep_original, original_lost_since, original_of, settle_original,
};

const TABLES: [&str; 4] = [
    "activities",
    "activity_bodies",
    "gps_tracks",
    "activity_metrics",
];

#[test]
fn an_upgrade_from_0_4_0_keeps_every_row_and_every_original_unmarked() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    let fit: Vec<u8> = (0..4000u32).map(|i| (i % 251) as u8).collect();
    let (before, key) = {
        let mut conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        let before: Vec<Option<i64>> = TABLES.iter().map(|t| row_count(&conn, t)).collect();
        let upto = version_before(include_str!(
            "../../src/migrations/m20261209_202838_ride_original_lost.sql"
        )) as usize;
        let scripts: Vec<M> = PersistentEngine::migration_scripts()[..upto]
            .iter()
            .copied()
            .map(M::up)
            .collect();
        Migrations::new(scripts).to_latest(&mut conn).unwrap();
        let key: String = conn
            .query_row("SELECT activity_id FROM activity_bodies LIMIT 1", [], |r| {
                r.get(0)
            })
            .unwrap();
        keep_original(&conn, &key, "file", "fit", &fit, 1).unwrap();
        (before, key)
    };
    assert!(before[0].unwrap_or(0) > 0, "the fixture holds activities");

    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let after: Vec<Option<i64>> = TABLES.iter().map(|t| row_count(&conn, t)).collect();
    assert_eq!(after, before, "every row is kept");
    assert_eq!(row_count(&conn, "ride_originals"), Some(1));
    assert_eq!(original_of(&conn, &key).unwrap(), Some(fit));
    assert_eq!(original_lost_since(&conn, &key).unwrap(), None);

    let damaged = {
        let mut body = Vec::new();
        std::io::Write::write_all(
            &mut flate2::write::DeflateEncoder::new(&mut body, flate2::Compression::default()),
            &[7u8; 64],
        )
        .unwrap();
        body
    };
    conn.execute(
        "UPDATE ride_originals SET body = ?1 WHERE activity_id = ?2",
        rusqlite::params![damaged, key],
    )
    .unwrap();
    assert_eq!(
        settle_original(&conn, &key, 5).unwrap(),
        OriginalState::Lost { since: 5 }
    );
    assert_eq!(row_count(&conn, "ride_originals"), Some(1));
}
