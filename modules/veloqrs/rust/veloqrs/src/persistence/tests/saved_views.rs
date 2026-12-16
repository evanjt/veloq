//! Scenario: an athlete keeps pages under names, renames, arranges and removes
//! them, closes the app and opens it again.
//!
//! Expected behaviour: the list answers what was kept, in the order arranged,
//! a name is one view whatever its case, and a name, an address or a list
//! outside the rules is refused with the list as it was.

use super::*;
use crate::persistence::PersistentEngine;

const SEASON: &str = "#/fitness?period=season&against=last";

fn open() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("views.db");
    drop(PersistentEngine::new(path.to_str().unwrap()).unwrap());
    (dir, path)
}

fn names(conn: &Connection) -> Vec<String> {
    list(conn).unwrap().into_iter().map(|v| v.name).collect()
}

#[test]
fn a_saved_view_is_listed_with_its_address() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(list(&engine.db).unwrap().is_empty());

    let saved = save(&engine.db, "  Runs this season ", SEASON, 100).unwrap();
    assert!(!saved.replaced);
    assert_eq!(saved.view.name, "Runs this season");
    assert_eq!(saved.view.address, SEASON);
    assert_eq!(saved.view.position, 0);
    assert_eq!(list(&engine.db).unwrap(), vec![saved.view]);
}

#[test]
fn saving_under_a_taken_name_in_another_case_replaces_its_address() {
    let engine = PersistentEngine::in_memory().unwrap();
    let first = save(&engine.db, "Épalinges loop", "#/routes/1", 100).unwrap();
    save(&engine.db, "Other", "#/routes/2", 110).unwrap();

    let again = save(&engine.db, "epalinges LOOP", "#/routes/9", 200).unwrap();
    assert!(again.replaced);
    assert_eq!(again.view.id, first.view.id);
    assert_eq!(again.view.address, "#/routes/9");
    assert_eq!(again.view.position, 0, "the view keeps its place");
    assert_eq!(again.view.created_at, 100.0);
    assert_eq!(again.view.updated_at, 200.0);
    assert_eq!(names(&engine.db), ["Épalinges loop", "Other"]);
}

#[test]
fn a_name_outside_the_rules_is_refused() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(save(&engine.db, "", "#/a", 1).is_err());
    assert!(save(&engine.db, "   ", "#/a", 1).is_err());
    assert!(save(&engine.db, &"n".repeat(81), "#/a", 1).is_err());
    save(&engine.db, &"é".repeat(80), "#/a", 1).expect("80 characters, not 80 bytes");
    assert_eq!(list(&engine.db).unwrap().len(), 1);
}

#[test]
fn an_address_outside_the_rules_is_refused() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(save(&engine.db, "A", "/fitness", 1).is_err());
    assert!(save(&engine.db, "A", "https://example.org/#/x", 1).is_err());
    assert!(save(&engine.db, "A", "", 1).is_err());
    assert!(save(&engine.db, "A", &format!("#/{}", "x".repeat(2000)), 1).is_err());
    save(&engine.db, "A", &format!("#/{}", "x".repeat(1998)), 1).expect("2,000 bytes");
    assert_eq!(list(&engine.db).unwrap().len(), 1);
}

#[test]
fn the_hundred_and_first_view_is_refused_but_a_replacement_is_not() {
    let engine = PersistentEngine::in_memory().unwrap();
    for n in 0..MAX_VIEWS {
        save(&engine.db, &format!("view {n}"), "#/a", 1).unwrap();
    }
    assert!(save(&engine.db, "one too many", "#/a", 1).is_err());
    assert_eq!(list(&engine.db).unwrap().len(), MAX_VIEWS);

    let again = save(&engine.db, "VIEW 7", "#/b", 2).unwrap();
    assert!(again.replaced);
    assert_eq!(list(&engine.db).unwrap().len(), MAX_VIEWS);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_onto_a_taken_name_is_refused_and_onto_its_own_is_not() {
    let engine = PersistentEngine::in_memory().unwrap();
    let a = save(&engine.db, "Alpha", "#/a", 1).unwrap().view;
    let b = save(&engine.db, "Beta", "#/b", 1).unwrap().view;

    assert!(rename(&engine.db, &b.id, "alpha", 2).is_err());
    assert!(rename(&engine.db, &b.id, "", 2).is_err());
    assert!(rename(&engine.db, "missing", "Gamma", 2).is_err());
    assert_eq!(names(&engine.db), ["Alpha", "Beta"]);

    let renamed = rename(&engine.db, &a.id, "ALPHA", 3).unwrap();
    assert_eq!(renamed.name, "ALPHA");
    assert_eq!(renamed.address, "#/a");
    assert_eq!(renamed.updated_at, 3.0);
    rename(&engine.db, &b.id, "Gamma", 4).unwrap();
    assert_eq!(names(&engine.db), ["ALPHA", "Gamma"]);
}

#[test]
fn a_reorder_persists_across_reopening_the_engine() {
    let (_dir, path) = open();
    let ids: Vec<String> = {
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        ["one", "two", "three"]
            .iter()
            .map(|name| save(&engine.db, name, "#/a", 1).unwrap().view.id)
            .collect()
    };
    {
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let order = vec![ids[2].clone(), ids[0].clone(), ids[1].clone()];
        reorder(&engine.db, &order).unwrap();
    }
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let held = list(&engine.db).unwrap();
    assert_eq!(
        held.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(),
        ["three", "one", "two"]
    );
    assert_eq!(
        held.iter().map(|v| v.position).collect::<Vec<_>>(),
        [0, 1, 2]
    );
}

#[test]
fn a_reorder_that_does_not_name_every_view_once_is_refused() {
    let engine = PersistentEngine::in_memory().unwrap();
    let a = save(&engine.db, "a", "#/a", 1).unwrap().view.id;
    let b = save(&engine.db, "b", "#/a", 1).unwrap().view.id;

    assert!(reorder(&engine.db, std::slice::from_ref(&a)).is_err());
    assert!(reorder(&engine.db, &[a.clone(), a.clone()]).is_err());
    assert!(reorder(&engine.db, &[a.clone(), b.clone(), "other".into()]).is_err());
    assert!(reorder(&engine.db, &[b.clone(), "other".into()]).is_err());
    assert_eq!(names(&engine.db), ["a", "b"]);
    reorder(&engine.db, &[b, a]).unwrap();
    assert_eq!(names(&engine.db), ["b", "a"]);
}

#[test]
fn removing_a_view_closes_the_gap_and_the_last_removal_empties_the_list() {
    let engine = PersistentEngine::in_memory().unwrap();
    let a = save(&engine.db, "a", "#/a", 1).unwrap().view.id;
    let b = save(&engine.db, "b", "#/a", 1).unwrap().view.id;
    let c = save(&engine.db, "c", "#/a", 1).unwrap().view.id;

    assert_eq!(remove(&engine.db, &b).unwrap(), "b");
    assert!(
        remove(&engine.db, &b).is_err(),
        "the second removal finds nothing"
    );
    let held = list(&engine.db).unwrap();
    assert_eq!(
        held.iter()
            .map(|v| (v.name.as_str(), v.position))
            .collect::<Vec<_>>(),
        [("a", 0), ("c", 1)]
    );
    let d = save(&engine.db, "d", "#/a", 2).unwrap().view;
    assert_eq!(d.position, 2);

    remove(&engine.db, &a).unwrap();
    remove(&engine.db, &c).unwrap();
    remove(&engine.db, &d.id).unwrap();
    assert!(list(&engine.db).unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_view_written_inside_an_open_write_transaction_is_undone_with_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    save(&engine.db, "Kept", "#/routes/1", 100).unwrap();

    let outcome: rusqlite::Result<()> = crate::persistence::in_write_txn(&engine.db, || {
        save(&engine.db, "Added", "#/routes/2", 110).unwrap();
        rename(&engine.db, &list(&engine.db).unwrap()[0].id, "Renamed", 120).unwrap();
        Err(rusqlite::Error::QueryReturnedNoRows)
    });

    assert!(outcome.is_err());
    assert_eq!(names(&engine.db), ["Kept"]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn views_written_inside_an_open_write_transaction_commit_with_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    save(&engine.db, "First", "#/routes/1", 100).unwrap();

    crate::persistence::in_write_txn(&engine.db, || {
        save(&engine.db, "Second", "#/routes/2", 110).unwrap();
        let id = list(&engine.db).unwrap()[0].id.clone();
        remove(&engine.db, &id).unwrap();
        Ok(())
    })
    .unwrap();

    assert_eq!(names(&engine.db), ["Second"]);
}
