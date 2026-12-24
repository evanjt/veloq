//! Scenario: a library holding a scanned import, written before a scanned
//! entry kept its ride's length, local start, rivals, listed name and the
//! entry it is a copy of, is opened by this build, and so is the library the
//! latest release shipped.
//!
//! Expected behaviour: every entry is kept as it was, the new columns read
//! empty on the entries written before them, so none is counted as a copy, an
//! entry recorded afterwards reads its facts back through the page of its
//! class, and a copy recorded afterwards is counted as a copy alone.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::import_runs::{self, Class, FileFacts, ScannedEntry};

#[test]
fn entries_scanned_before_the_facts_read_back_with_them_empty() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = seed_at_version(
        &path,
        version_before(include_str!(
            "../../src/migrations/m20261219_034859_import_entry_facts.sql"
        )),
    );
    seed.execute_batch(
        "INSERT INTO import_runs
             (id, origin, collection_digest, state, path, scanned_at, total_entries, started_at)
         VALUES (7, 'picker', 'feed02', 'previewed', '/collection', 1700000100, 1, 1700000000);
         INSERT INTO import_entries
             (run_id, idx, path, size, sha256, class, activity_id, start_utc, sport, adds)
         VALUES (7, 0, 'a.fit', 10, 'aa', 'new', NULL, 1700000000, 'Ride', NULL);",
    )
    .unwrap();
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    let kept = import_runs::scanned_page(&conn, 7, Class::New, 0, 10).unwrap();
    assert_eq!(kept.len(), 1, "the entry is kept");
    assert_eq!(kept[0].path, "a.fit");
    assert_eq!(kept[0].facts.start_utc, Some(1_700_000_000));
    assert_eq!(kept[0].facts.start_local, None);
    assert_eq!(kept[0].facts.elapsed_s, None);
    assert_eq!(kept[0].facts.distance_m, None);
    assert!(kept[0].rivals.is_empty());
    assert_eq!(kept[0].listed_name, None);

    import_runs::record_scanned(
        &conn,
        7,
        &ScannedEntry {
            idx: 1,
            path: "b.fit".into(),
            size: Some(12),
            sha256: Some("bb".into()),
            class: Class::New,
            activity_id: None,
            adds: Vec::new(),
            rivals: vec!["r1".into(), "r2".into()],
            reason: None,
            facts: FileFacts {
                start_utc: Some(1_700_003_600),
                start_local: Some(1_700_010_800),
                elapsed_s: Some(1_800),
                distance_m: Some(9_500.5),
                sport: Some("Ride".into()),
                ..FileFacts::default()
            },
            listed_name: Some("Lakeside loop".into()),
            copy_of: None,
        },
        1_700_000_200,
    )
    .unwrap();
    let page = import_runs::scanned_page(&conn, 7, Class::New, 0, 10).unwrap();
    assert_eq!(page[1].rivals, ["r1", "r2"]);
    assert_eq!(page[1].facts.start_local, Some(1_700_010_800));
    assert_eq!(page[1].facts.elapsed_s, Some(1_800));
    assert_eq!(page[1].facts.distance_m, Some(9_500.5));
    assert_eq!(page[1].listed_name.as_deref(), Some("Lakeside loop"));

    import_runs::record_scanned(
        &conn,
        7,
        &ScannedEntry {
            idx: 2,
            path: "copy/b.fit".into(),
            size: Some(12),
            sha256: Some("bb".into()),
            class: Class::New,
            activity_id: None,
            adds: Vec::new(),
            rivals: Vec::new(),
            reason: None,
            facts: FileFacts::default(),
            listed_name: None,
            copy_of: Some(1),
        },
        1_700_000_300,
    )
    .unwrap();
    let counts = import_runs::class_counts(&conn, 7).unwrap();
    assert_eq!((counts.new, counts.copies), (2, 1), "{counts:?}");
    assert_eq!(
        import_runs::scanned_page(&conn, 7, Class::New, 0, 10)
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn the_latest_release_keeps_its_import_entries() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let seed = Connection::open(&path).unwrap();
    replay_library(&seed, latest_release().library.expect("a library fixture"));
    let before = row_count(&seed, "import_entries");
    drop(seed);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "import_entries").unwrap_or(0),
        before.unwrap_or(0)
    );
}
