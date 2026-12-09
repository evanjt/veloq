//! Scenario: a library holds linked devices, one connected 40 days ago and one
//! never connected, and is opened by the build that gives a link a lifetime.
//!
//! Expected behaviour: both rows are kept and both start a full life from the
//! moment of the upgrade, so no link lapses because of it. A library written by
//! the last release opens with the renewal column present.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::time::{SystemTime, UNIX_EPOCH};
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::linked_devices;

const DAY: i64 = 86_400;

fn reopen(path: &std::path::Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

fn renewed_at(conn: &Connection, id: i64) -> i64 {
    conn.query_row(
        "SELECT renewed_at FROM linked_devices WHERE id = ?1",
        [id],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn every_link_present_at_the_upgrade_starts_a_full_life_from_it() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = seed_at_version(&path, 110);
    let started = unix_now();
    before
        .execute_batch(&format!(
            "INSERT INTO linked_devices (id, fingerprint, name, created_at, last_seen_at, kind, scope)
             VALUES (1, 'sha-256 0D:01', 'Kite on Plinth', {created}, {seen}, 'browser', 'read'),
                    (2, 'sha-256 0D:02', 'Lantern', {created}, NULL, 'computer', 'read,import');",
            created = started - 90 * DAY,
            seen = started - 40 * DAY,
        ))
        .unwrap();
    drop(before);

    reopen(&path);
    let finished = unix_now();

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    for id in [1, 2] {
        let renewed = renewed_at(&conn, id);
        assert!(
            (started..=finished).contains(&renewed),
            "link {id} renewed at {renewed}, upgrade ran between {started} and {finished}"
        );
    }
    let listed = linked_devices::list(&conn, &[], finished).unwrap();
    assert_eq!(listed.len(), 2, "{listed:?}");
    assert!(linked_devices::is_pinned(&conn, "sha-256 0D:01", finished).unwrap());
    assert!(linked_devices::is_pinned(&conn, "sha-256 0D:02", finished).unwrap());
    let lapse = finished + 30 * DAY + 1;
    assert!(!linked_devices::is_pinned(&conn, "sha-256 0D:01", lapse + 1).unwrap());
    assert_eq!(
        linked_devices::remove_lapsed(&conn, lapse + 1)
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn the_last_releases_library_opens_with_the_renewal_column() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    Connection::open(&path)
        .unwrap()
        .execute_batch(
            latest_release()
                .library
                .expect("the latest release has a library"),
        )
        .unwrap();
    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    let has_column: bool = conn
        .query_row(
            "SELECT COUNT(*) > 0 FROM pragma_table_info('linked_devices') WHERE name = 'renewed_at'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(has_column);
    assert!(
        linked_devices::list(&conn, &[], unix_now())
            .unwrap()
            .is_empty()
    );
}
