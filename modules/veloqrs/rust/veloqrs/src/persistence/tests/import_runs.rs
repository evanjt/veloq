//! Scenario: an athlete scans two collections, confirms the first and leaves
//! the second at its preview, then opens the import screen again.
//!
//! Expected behaviour: the history lists both runs newest first with their
//! counts and whether each was confirmed, and only the unconfirmed one can be
//! dropped, taking its entries with it. Each refusal reason is written as a
//! sentence and reads back from its token.

use super::{
    Class, FileFacts, Origin, ScannedEntry, confirm_run, drop_scan, end_scan, history, open_scan,
    record_scanned,
};
use crate::persistence::PersistentEngine;
use rusqlite::Connection;

fn entry(idx: u64, class: Class) -> ScannedEntry {
    ScannedEntry {
        idx,
        path: format!("ride-{idx}.fit"),
        size: Some(10),
        sha256: None,
        class,
        activity_id: None,
        adds: Vec::new(),
        rivals: Vec::new(),
        reason: None,
        facts: FileFacts::default(),
        listed_name: None,
        copy_of: None,
    }
}

fn scan(conn: &Connection, label: &str, at: i64, classes: &[Class]) -> i64 {
    let id = open_scan(conn, Origin::Picker, Some(label), "/pick", label, at).unwrap();
    for (idx, class) in classes.iter().enumerate() {
        record_scanned(conn, id, &entry(idx as u64, *class), at).unwrap();
    }
    end_scan(conn, id, classes.len() as u64, at + 1).unwrap();
    id
}

fn entries_of(conn: &Connection, run_id: i64) -> i64 {
    conn.query_row(
        "SELECT count(*) FROM import_entries WHERE run_id = ?1",
        [run_id],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn the_history_lists_runs_newest_first_with_counts_and_confirmation() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let first = scan(
        conn,
        "spring",
        1_700_000_000,
        &[Class::New, Class::New, Class::Held, Class::Unreadable],
    );
    confirm_run(conn, first, 1_700_000_100).unwrap();
    let second = scan(
        conn,
        "summer",
        1_700_001_000,
        &[Class::New, Class::Enhances],
    );

    let runs = history(conn, 10).unwrap();

    let ids: Vec<i64> = runs.iter().map(|r| r.run.id).collect();
    assert_eq!(ids, [second, first]);
    assert_eq!(runs[0].run.label.as_deref(), Some("summer"));
    assert!(!runs[0].confirmed);
    assert_eq!((runs[0].classes.new, runs[0].classes.enhances), (1, 1));
    assert!(runs[1].confirmed);
    assert_eq!(
        (
            runs[1].classes.new,
            runs[1].classes.held,
            runs[1].classes.unreadable
        ),
        (2, 1, 1)
    );
    assert_eq!(history(conn, 1).unwrap().len(), 1, "the limit holds");
}

#[test]
fn only_a_previewed_unconfirmed_run_can_be_dropped() {
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let confirmed = scan(conn, "kept", 1_700_000_000, &[Class::New]);
    confirm_run(conn, confirmed, 1_700_000_100).unwrap();
    let dismissed = scan(conn, "dismissed", 1_700_001_000, &[Class::New, Class::Held]);

    assert!(
        !drop_scan(conn, confirmed).unwrap(),
        "a confirmed run stays"
    );
    assert_eq!(entries_of(conn, confirmed), 1);
    assert!(drop_scan(conn, dismissed).unwrap());
    assert_eq!(entries_of(conn, dismissed), 0, "its entries go with it");
    assert!(
        !drop_scan(conn, dismissed).unwrap(),
        "a second drop finds nothing"
    );
    assert!(!drop_scan(conn, 9_999).unwrap());
    let ids: Vec<i64> = history(conn, 10)
        .unwrap()
        .iter()
        .map(|r| r.run.id)
        .collect();
    assert_eq!(ids, [confirmed]);
}

/// Scenario: a library holds import entries and read files written before a
/// refusal's reason had a column of its own, each with the English sentence
/// the import wrote.
///
/// Expected behaviour: the upgrade names the reason of each sentence, keeps a
/// failure's own words as its detail and drops a sentence its reason says in
/// full. A refused entry whose sentence it does not know reads as unreadable
/// with that sentence as its detail, and an entry with no refusal has none.
#[test]
fn an_upgrade_names_the_reason_of_each_refusal_written_as_a_sentence() {
    use super::{FfiImportReason as Reason, Outcome, Refusal, entries_with, seen};
    use crate::persistence::schema::old_library;
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("upgraded.db");
    let scripts = PersistentEngine::migration_scripts();
    let before = scripts
        .iter()
        .position(|script| script.contains("import_entries ADD COLUMN reason_kind"))
        .expect("the migration that adds the reason column");
    {
        let old = old_library::create_at_schema(&path, before);
        old.execute_batch(
            "INSERT INTO import_runs (id, origin, state, started_at) VALUES (1, 'picker', 'done', 0);
             INSERT INTO import_entries (run_id, idx, path, outcome, reason) VALUES
                 (1, 0, 'course.fit', 'not_activity', 'the file is not an activity'),
                 (1, 1, 'lakeside.gpx', 'not_activity', 'the file is a route, not an activity'),
                 (1, 2, 'moved.fit', 'unreadable', 'the file changed since the import was scanned'),
                 (1, 3, 'crash.fit', 'unreadable', 'reading this file ended the app twice'),
                 (1, 4, 'bad.fit', 'unreadable', 'the original did not decode: eof'),
                 (1, 5, 'full.fit', 'unreadable', 'the activity did not store: no space left'),
                 (1, 6, 'locked.fit', 'unreadable', 'the entry is encrypted'),
                 (1, 7, 'blank.fit', 'unreadable', NULL),
                 (1, 8, 'ride.fit', 'stored', NULL);
             INSERT INTO import_seen (sha256, outcome, reason, seen_at)
                 VALUES ('aa', 'not_activity', 'the file is a route, not an activity', 0);",
        )
        .unwrap();
    }

    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();

    let listed = entries_with(
        &engine.db,
        1,
        &[Outcome::NotActivity, Outcome::Unreadable, Outcome::Stored],
        20,
    )
    .unwrap();
    let read: Vec<(&str, Option<Refusal>)> = listed
        .iter()
        .map(|entry| (entry.path.as_str(), entry.reason.clone()))
        .collect();
    assert_eq!(
        read,
        [
            ("course.fit", Some(Refusal::of(Reason::NotActivity))),
            ("lakeside.gpx", Some(Refusal::of(Reason::Route))),
            ("moved.fit", Some(Refusal::of(Reason::ChangedSinceScan))),
            ("crash.fit", Some(Refusal::of(Reason::LeftOut))),
            (
                "bad.fit",
                Some(Refusal::with(
                    Reason::DidNotDecode,
                    "the original did not decode: eof"
                ))
            ),
            (
                "full.fit",
                Some(Refusal::with(
                    Reason::NotStored,
                    "the activity did not store: no space left"
                ))
            ),
            (
                "locked.fit",
                Some(Refusal::with(Reason::Unreadable, "the entry is encrypted"))
            ),
            ("blank.fit", Some(Refusal::of(Reason::Unreadable))),
            ("ride.fit", None),
        ]
    );
    let file = seen(&engine.db, "aa").unwrap().expect("the read file");
    assert_eq!(file.reason, Some(Refusal::of(Reason::Route)));
}

/// Scenario: every reason an import refuses a file for is stored by its
/// token and read back.
///
/// Expected behaviour: each token is its own and reads back as the reason it
/// was written from; a token this build does not know reads as unreadable
/// with its detail kept.
#[test]
fn each_refusal_reason_reads_back_from_its_token() {
    use super::{FfiImportReason as Reason, Refusal};
    let tokens: std::collections::HashSet<&str> =
        Reason::ALL.iter().map(|reason| reason.token()).collect();
    assert_eq!(tokens.len(), Reason::ALL.len());
    for reason in Reason::ALL {
        assert_eq!(Reason::from_token(reason.token()), Some(reason));
        assert_eq!(
            Refusal::from_columns(Some(reason.token().to_string()), None),
            Some(Refusal::of(reason))
        );
    }
    assert_eq!(
        Refusal::from_columns(Some("later_reason".to_string()), Some("why".to_string())),
        Some(Refusal::with(Reason::Unreadable, "why"))
    );
    assert_eq!(Refusal::from_columns(None, None), None);
}
