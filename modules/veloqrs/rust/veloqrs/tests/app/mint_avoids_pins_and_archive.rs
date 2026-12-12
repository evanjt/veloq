//! A minted content id must never land on an id the database still names.
//!
//! `section_pins` and the ledger, the cutover's archived states among it, have
//! no FK to `sections` and outlive the wipe, so an id retired from `sections`
//! can still be claimed there. A mint that only scanned the live rows could
//! re-issue it, and the re-minted section would inherit a dead pin.

use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn open() -> (TempDir, PersistentEngine, String) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("mint.db");
    let db_path = path.to_str().unwrap().to_string();
    let engine = PersistentEngine::new(&db_path).expect("engine");
    (dir, engine, db_path)
}

#[test]
fn a_pinned_or_archived_id_is_never_free_to_mint() {
    // (label, the row that keeps the id taken, the id, why it stays taken)
    let cases = [
        (
            "a_pinned_id_is_never_free_to_mint",
            "INSERT INTO section_pins (section_id, version) VALUES ('pinned-ghost', 3)",
            "pinned-ghost",
            "a pin outlives the sections row, so its id is still taken",
        ),
        (
            "an_archived_id_is_never_free_to_mint",
            "INSERT INTO section_history (section_id, kind, details)
         VALUES ('archived-ghost', 'archived', '{\"token\":\"cutover-1\"}')",
            "archived-ghost",
            "an archived state can be rolled back to, so its id is still spoken for",
        ),
    ];
    for (label, insert, id, why) in cases {
        let (_dir, engine, db_path) = open();

        let conn = Connection::open(&db_path).expect("open");
        conn.execute(insert, [])
            .expect("insert the row that keeps the id");
        drop(conn);

        assert!(
            engine
                .section_ids_a_mint_must_avoid()
                .expect("ids")
                .contains(id),
            "{label}: {why}"
        );
    }
}

#[test]
fn an_unreadable_id_table_is_an_error_not_an_empty_set() {
    let (_dir, engine, db_path) = open();

    let conn = Connection::open(&db_path).expect("open");
    conn.execute("DROP TABLE section_pins", [])
        .expect("drop pins");
    drop(conn);

    assert!(
        engine.section_ids_a_mint_must_avoid().is_err(),
        "an empty set would let a mint take an id the database still names"
    );
}
