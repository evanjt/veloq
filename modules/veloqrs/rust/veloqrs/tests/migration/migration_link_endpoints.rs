//! Scenario: a library from the first 0.4 release, which has no linked
//! devices, is opened by this build.
//!
//! Expected behaviour: the upgrade keeps every activity, track and metric,
//! and a device linked afterwards keeps the relay and STUN server it was made
//! at beside a link that names none.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .expect(table)
}

#[test]
fn an_upgrade_from_the_first_0_4_release_keeps_every_row_and_links_keep_their_addresses() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let release = RELEASES
        .iter()
        .find(|release| release.name == "0.4.0")
        .expect("the 0.4.0 release row");
    assert_eq!(release.user_version, 79);
    let before = {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(release.library.expect("a library fixture"))
            .unwrap();
        (
            count(&conn, "activities"),
            count(&conn, "gps_tracks"),
            count(&conn, "activity_metrics"),
        )
    };
    assert!(before.0 > 0, "the fixture holds activities");

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        (
            count(&conn, "activities"),
            count(&conn, "gps_tracks"),
            count(&conn, "activity_metrics"),
        ),
        before,
        "every row is kept"
    );
    for (fingerprint, relay) in [
        ("sha-256 AA:AA", None),
        ("sha-256 BB:BB", Some("wss://relay.example.org/link/")),
    ] {
        conn.execute(
            "INSERT INTO linked_devices (fingerprint, name, created_at, relay)
             VALUES (?1, 'Script', 1, ?2)",
            rusqlite::params![fingerprint, relay],
        )
        .unwrap();
    }
    let kept: Vec<(Option<String>, Option<String>)> = conn
        .prepare("SELECT relay, stun FROM linked_devices ORDER BY id")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        kept,
        vec![
            (None, None),
            (Some("wss://relay.example.org/link/".into()), None)
        ]
    );
}
