//! Scenario: a library with a watch following a live lift is opened by a build
//! that judges a watch press stale only after the phone moved the set in hand
//! or changed what an address names.
//!
//! Expected behaviour: the upgrade keeps the link row and every value in it,
//! gives it its place number as the address number, so a press judged stale
//! before the upgrade stays stale, and no addresses. No row is added.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};
use tempfile::TempDir;

const MIGRATION: &str =
    include_str!("../../src/migrations/m20261223_072526_watch_link_address.sql");

fn migrate(conn: &mut Connection, up_to: usize) {
    let prefix: Vec<M> = veloqrs::PersistentEngine::migration_scripts()[..up_to]
        .iter()
        .copied()
        .map(M::up)
        .collect();
    Migrations::new(prefix).to_latest(conn).unwrap();
}

#[test]
fn an_upgrade_keeps_the_link_row_and_takes_its_place_number_as_the_address_number() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let mut conn = Connection::open(dir.path().join("library.db")).unwrap();
    let at = version_before(MIGRATION) as usize;
    migrate(&mut conn, at);
    assert!(!columns_of(&conn, "strength_watch_link").contains(&"address_no".to_string()));
    conn.execute(
        "INSERT INTO strength_watch_link
             (session_id, last_seq, place_no, plan_rev, owed, paused_at, heard_at)
         VALUES ('lift-1', 7, 3, 2, 1, 1800000030, 1800000040)",
        [],
    )
    .unwrap();

    migrate(&mut conn, at + 1);

    let columns = columns_of(&conn, "strength_watch_link");
    for column in ["address_no", "addresses"] {
        assert!(columns.contains(&column.to_string()), "{column} is added");
    }
    type Row = (i64, i64, i64, i64, Option<i64>, Option<i64>, i64, String);
    let row: Row = conn
        .query_row(
            "SELECT last_seq, place_no, plan_rev, owed, paused_at, heard_at, address_no,
                    addresses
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
                    row.get(6)?,
                    row.get(7)?,
                ))
            },
        )
        .unwrap();
    assert_eq!(
        row,
        (
            7,
            3,
            2,
            1,
            Some(1_800_000_030),
            Some(1_800_000_040),
            3,
            "[]".to_string()
        )
    );
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM strength_watch_link", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(rows, 1);
}
