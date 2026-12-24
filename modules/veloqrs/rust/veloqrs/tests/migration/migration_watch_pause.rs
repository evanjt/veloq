//! Scenario: a library with a watch following a live lift is opened by a build
//! that records when the watch paused the lift and when it last spoke.
//!
//! Expected behaviour: the upgrade keeps the link row and every value in it,
//! and adds the two columns empty, so a lift the watch holds open is not
//! mistaken for a paused one.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;

const MIGRATION: &str = include_str!("../../src/migrations/m20261223_020755_watch_pause.sql");

fn migrate(conn: &mut Connection, up_to: usize) {
    let prefix: Vec<M> = veloqrs::PersistentEngine::migration_scripts()[..up_to]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
}

#[test]
fn an_upgrade_keeps_the_link_row_and_adds_the_columns_empty() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let mut conn = Connection::open(dir.path().join("library.db")).unwrap();
    let at = version_before(MIGRATION) as usize;
    migrate(&mut conn, at);
    assert!(!columns_of(&conn, "strength_watch_link").contains(&"paused_at".to_string()));
    conn.execute(
        "INSERT INTO strength_watch_link (session_id, last_seq, place_no, plan_rev, owed)
         VALUES ('lift-1', 7, 3, 2, 1)",
        [],
    )
    .unwrap();

    migrate(&mut conn, at + 1);

    let columns = columns_of(&conn, "strength_watch_link");
    for column in ["paused_at", "heard_at"] {
        assert!(columns.contains(&column.to_string()), "{column} is added");
    }
    let (seq, place, rev, owed, paused, heard): (i64, i64, i64, i64, Option<i64>, Option<i64>) =
        conn.query_row(
            "SELECT last_seq, place_no, plan_rev, owed, paused_at, heard_at
             FROM strength_watch_link WHERE session_id = 'lift-1'",
            [],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .unwrap();
    assert_eq!((seq, place, rev, owed), (7, 3, 2, 1));
    assert_eq!((paused, heard), (None, None));
}
