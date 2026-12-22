//! The pack state table on a library upgraded from the last release.
//!
//! Expected behaviour: the last release's library opens with no month sealed
//! and every ride it held, and a pack run over it seals each month its rides
//! fall in, leaves the rides as they were and saves its state across a reopen.
//! A destination that takes a pack records the rides it holds, and a
//! destination the run reached that missed it keeps the month off the
//! library's carried count.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::seal::pack_run::{
    DESTINATION_STAMPS_KEY, mark_pack_carried, run_pack_backup_at,
};
use veloqrs::persistence::seal::{OsRandom, Sealing};
use veloqrs::persistence::settings::set_settings_on;

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect("count")
}

#[test]
fn an_upgraded_library_is_sealed_month_by_month_and_keeps_every_ride() {
    let _serial_state = super::serial_state();
    let release = latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    Connection::open(&path)
        .expect("open fixture")
        .execute_batch(release.library.expect("the latest release has a library"))
        .expect("replay fixture");

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(count(&conn, "pack_state"), 0);
    let bodies = count(&conn, "activity_bodies");
    let activities = count(&conn, "activities");
    drop(conn);

    let staging = TempDir::new().expect("staging");
    let sealing = Sealing::new(b"upgrade", &mut OsRandom).expect("sealing");
    let run = run_pack_backup_at(
        path.to_str().unwrap(),
        staging.path(),
        &sealing,
        &|| None,
        &[],
    )
    .expect("the run");
    assert_eq!(i64::from(run.rides), bodies);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine again");
    engine.load().expect("load again");
    drop(engine);
    let conn = Connection::open(&path).expect("reopen again");
    assert_eq!(count(&conn, "pack_state"), i64::from(run.months));
    assert_eq!(count(&conn, "activity_bodies"), bodies);
    assert_eq!(count(&conn, "activities"), activities);
    assert_eq!(count(&conn, "pack_carried"), 0);

    set_settings_on(
        &conn,
        &[(
            DESTINATION_STAMPS_KEY.to_string(),
            r#"{"folder":{"at":1,"to":"f"},"webdav":{"at":2,"to":"w"}}"#.to_string(),
        )],
    )
    .expect("stamp the destinations");
    let first = &run.staged[0].name;
    let (month, rides): (String, i64) = conn
        .query_row(
            "SELECT month, rides FROM pack_state ORDER BY month LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the first month");
    mark_pack_carried(
        &conn,
        first,
        &["folder".to_string()],
        &["webdav".to_string()],
    )
    .expect("mark the pack");
    let held: Vec<(String, String, i64)> = conn
        .prepare("SELECT destination, month, rides FROM pack_carried")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(held, [("folder".to_string(), month, rides)]);
    assert_eq!(
        conn.query_row(
            "SELECT COUNT(*) FROM pack_state WHERE carried = 1",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
}
