//! Scenario: a library holds several links that are one browser paired again
//! after it lost its keys, each under the same name and kind, beside other
//! devices, and is opened by this build.
//!
//! Expected behaviour: each name and kind is one device, the most recently
//! connected, keeping the earliest link date and every connection and write the
//! others recorded; every other row is kept as it was.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::linked_devices;

fn reopen(path: &std::path::Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0)).unwrap()
}

#[test]
fn links_of_one_browser_paired_again_collapse_into_the_last_connected() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = seed_at_version(&path, 109);
    before
        .execute_batch(
            "INSERT INTO linked_devices (id, fingerprint, name, created_at, last_seen_at, kind, scope)
             VALUES (1, 'sha-256 0C:01', 'Kite on Plinth', 100, 150, 'browser', 'read,edit'),
                    (2, 'sha-256 0C:02', 'Kite on Plinth', 200, 400, 'browser', 'read'),
                    (3, 'sha-256 0C:03', 'Kite on Plinth', 300, NULL, 'browser', 'read'),
                    (4, 'sha-256 0C:04', 'Kite on Plinth', 50, 500, 'computer', 'read'),
                    (5, 'sha-256 0C:05', 'Lantern', 60, 70, 'browser', 'read,import');
             INSERT INTO linked_connections (device_id, started_at, remote_address, this_network)
             VALUES (1, 140, '203.0.113.1', 0), (2, 390, '203.0.113.2', 0),
                    (4, 490, '203.0.113.4', 0), (5, 65, '203.0.113.5', 0);
             INSERT INTO remote_writes (device_id, method, target_id, summary, at)
             VALUES (1, 'section.rename', 's1', 'one', 145), (3, 'section.rename', 's3', 'three', 310);",
        )
        .unwrap();
    drop(before);

    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let listed = linked_devices::list(&conn, &[], 1_000).unwrap();
    assert_eq!(listed.len(), 3, "{listed:?}");

    let kite = listed
        .iter()
        .find(|device| device.name == "Kite on Plinth" && device.kind == "browser")
        .expect("the browser kept");
    assert_eq!(kite.id, "2", "the most recently connected is kept");
    assert_eq!(kite.created_at, 100.0, "the earliest link date is kept");
    assert_eq!(kite.last_seen_at, Some(400.0));
    assert_eq!(kite.scope, ["read"]);
    assert!(linked_devices::is_pinned(&conn, "sha-256 0C:02", 1_000).unwrap());
    assert!(!linked_devices::is_pinned(&conn, "sha-256 0C:01", 1_000).unwrap());
    assert!(!linked_devices::is_pinned(&conn, "sha-256 0C:03", 1_000).unwrap());
    assert_eq!(
        linked_devices::recent_connections(&conn, "2", 10)
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        linked_devices::recent_writes(&conn, "2", 10).unwrap().len(),
        2
    );

    let computer = listed
        .iter()
        .find(|device| device.kind == "computer")
        .unwrap();
    assert_eq!((computer.id.as_str(), computer.created_at), ("4", 50.0));
    let lantern = listed
        .iter()
        .find(|device| device.name == "Lantern")
        .unwrap();
    assert_eq!(lantern.scope, ["read", "import"]);
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM linked_connections"), 4);
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM remote_writes"), 2);
}
