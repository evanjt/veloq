//! Scenario: an athlete scans two collections, confirms the first and leaves
//! the second at its preview, then opens the import screen again.
//!
//! Expected behaviour: the history lists both runs newest first with their
//! counts and whether each was confirmed, and only the unconfirmed one can be
//! dropped, taking its entries with it.
//!
//! Scenario: a collection of 4,000 files is scanned and the import screen
//! reads its preview, history and progress.
//!
//! Expected behaviour: the reads that return one page cost the same number of
//! SQLite virtual machine steps beside a 200-file run as beside a 4,000-file
//! one even when the run has no failed or ambiguous file to list, and the reads that count a run cost steps in proportion to its files.
//! The steps come from SQLite's progress handler, which reads no clock.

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
