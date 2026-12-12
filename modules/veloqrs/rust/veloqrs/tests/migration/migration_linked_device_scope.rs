//! Scenario: a library with a browser linked before devices held a scope, and a
//! library from the newest release, are opened by this build.
//!
//! Expected behaviour: the browser linked before keeps every right it had, a
//! device linked afterwards holds only what it is granted, and the newest
//! release's library opens with no devices and the columns in place.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::linked_devices;
use veloqrs::remote::scope::Scopes;

const LAPTOP: &str = "sha-256 AA:BB:CC:01";
const SCRIPT: &str = "sha-256 AA:BB:CC:02";

fn reopen(path: &std::path::Path) {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
}

#[test]
fn a_browser_linked_before_scopes_keeps_every_right_it_had() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let before = seed_at_version(&path, 106);
    assert!(!columns_of(&before, "linked_devices").contains(&"scope".to_string()));
    before
        .execute(
            "INSERT INTO linked_devices (fingerprint, name, created_at) VALUES (?1, 'Firefox', 5)",
            [LAPTOP],
        )
        .unwrap();
    drop(before);

    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let listed = linked_devices::list(&conn, &[], 1_700_000_000).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].name, "Firefox");
    assert_eq!(listed[0].kind, "browser");
    assert_eq!(listed[0].scope, ["read", "edit", "import", "delete"]);
    assert_eq!(
        linked_devices::scope_of(&conn, LAPTOP, 1_700_000_000).unwrap(),
        Some(Scopes::LEGACY)
    );
}

#[test]
fn a_device_linked_after_the_upgrade_holds_only_what_it_was_granted() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    drop(seed_at_version(&path, 106));
    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    linked_devices::add_with_scope(
        &conn,
        "Analysis script",
        SCRIPT,
        None,
        10,
        "computer",
        Scopes::parse(["edit"]).unwrap(),
    )
    .unwrap();
    let scope = linked_devices::scope_of(&conn, SCRIPT, 10)
        .unwrap()
        .unwrap();
    assert_eq!(scope.words(), ["read", "edit"]);
    assert_eq!(
        linked_devices::scope_of(&conn, "sha-256 FF", 10).unwrap(),
        None
    );

    linked_devices::add_with_scope(
        &conn,
        "Analysis script",
        SCRIPT,
        None,
        11,
        "computer",
        Scopes::READ_ONLY,
    )
    .unwrap();
    assert_eq!(
        linked_devices::scope_of(&conn, SCRIPT, 10).unwrap(),
        Some(Scopes::READ_ONLY),
        "linking again replaces what was granted"
    );
}

#[test]
fn the_newest_release_library_opens_with_no_devices_and_a_scope_column() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    Connection::open(&path)
        .unwrap()
        .execute_batch(latest_release().library.expect("a library fixture"))
        .unwrap();

    reopen(&path);

    let conn = Connection::open(&path).unwrap();
    assert!(
        linked_devices::list(&conn, &[], 1_700_000_000)
            .unwrap()
            .is_empty()
    );
    let columns = columns_of(&conn, "linked_devices");
    assert!(columns.contains(&"kind".to_string()) && columns.contains(&"scope".to_string()));
}
