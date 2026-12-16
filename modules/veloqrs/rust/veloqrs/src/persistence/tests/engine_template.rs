use crate::persistence::PersistentEngine;

#[test]
fn a_second_in_memory_engine_runs_no_migration() {
    let _first = PersistentEngine::in_memory().unwrap();
    let before = PersistentEngine::migration_passes_run();
    let _second = PersistentEngine::in_memory().unwrap();
    assert_eq!(PersistentEngine::migration_passes_run(), before);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_replay_from_empty_reaches_the_latest_version() {
    let mut conn = rusqlite::Connection::open_in_memory().unwrap();
    PersistentEngine::init_schema(&mut conn).unwrap();
    let applied: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        applied as usize,
        PersistentEngine::migration_scripts().len()
    );
}
