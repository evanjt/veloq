//! A record backup carries the athlete's saved views in their order, and a
//! restore places them at the end of the library's own list: a view the
//! library already holds, by id or by name, stays as the athlete last left it.

use crate::persistence::PersistentEngine;
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::saved_views::{list, save};

fn names(engine: &PersistentEngine) -> Vec<String> {
    list(&engine.db)
        .unwrap()
        .into_iter()
        .map(|view| view.name)
        .collect()
}

fn backup_with_two_views() -> String {
    let engine = PersistentEngine::in_memory().unwrap();
    save(&engine.db, "Season", "#/fitness?period=season", 10).unwrap();
    save(&engine.db, "Rides", "#/activities", 11).unwrap();
    let payload = collect_record_payload(&engine.db).unwrap();
    assert_eq!(
        payload
            .entries
            .iter()
            .filter(|row| row.table == "saved_views")
            .count(),
        2
    );
    serde_json::to_string(&payload).unwrap()
}

#[test]
fn a_backup_of_two_views_restores_them_in_order() {
    let json = backup_with_two_views();
    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!(names(&fresh), ["Season", "Rides"]);
    let held = list(&fresh.db).unwrap();
    assert_eq!(held[0].address, "#/fitness?period=season");
    assert_eq!(
        held.iter().map(|view| view.position).collect::<Vec<_>>(),
        [0, 1]
    );
}

#[test]
fn a_restore_keeps_the_view_the_library_holds_under_the_same_name() {
    let json = backup_with_two_views();
    let mut engine = PersistentEngine::in_memory().unwrap();
    save(&engine.db, "Other", "#/routes", 1).unwrap();
    save(&engine.db, "season", "#/compare", 2).unwrap();

    engine.restore_record_json(&json).unwrap();
    engine.restore_record_json(&json).unwrap();

    assert_eq!(names(&engine), ["Other", "season", "Rides"]);
    assert_eq!(list(&engine.db).unwrap()[1].address, "#/compare");
}
