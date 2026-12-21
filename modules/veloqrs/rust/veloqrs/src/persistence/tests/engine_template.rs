use crate::persistence::PersistentEngine;

#[test]
fn a_second_in_memory_engine_runs_no_migration() {
    let _first = PersistentEngine::in_memory().unwrap();
    let before = PersistentEngine::migration_passes_run();
    let _second = PersistentEngine::in_memory().unwrap();
    assert_eq!(PersistentEngine::migration_passes_run(), before);
}

#[test]
fn a_fresh_on_disk_engine_runs_no_migration() {
    let _warm = PersistentEngine::in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("fresh.db");
    let before = PersistentEngine::migration_passes_run();
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    assert_eq!(PersistentEngine::migration_passes_run(), before);
    drop(engine);
    let reopened = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    assert_eq!(PersistentEngine::migration_passes_run(), before);
    drop(reopened);
}

#[test]
fn an_existing_unmigrated_file_still_runs_its_migrations() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.db");
    std::fs::File::create(&path).unwrap();
    let before = PersistentEngine::migration_passes_run();
    let _engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    assert!(PersistentEngine::migration_passes_run() > before);
}

#[test]
fn a_migration_on_another_thread_is_not_counted_here() {
    let _warm = PersistentEngine::in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let before = PersistentEngine::migration_passes_run();
    let old = dir.path().join("old.db");
    std::thread::spawn(move || {
        std::fs::File::create(&old).unwrap();
        let _engine = PersistentEngine::new(old.to_str().unwrap()).unwrap();
    })
    .join()
    .unwrap();
    let fresh = dir.path().join("fresh.db");
    let _engine = PersistentEngine::new(fresh.to_str().unwrap()).unwrap();
    assert_eq!(PersistentEngine::migration_passes_run(), before);
}

#[test]
fn threads_building_a_missing_template_all_open_it() {
    use crate::persistence::schema::template::load_from;
    const THREADS: usize = 8;
    const ROUNDS: usize = 3;
    for _ in 0..ROUNDS {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("template.db");
        let start = std::sync::Arc::new(std::sync::Barrier::new(THREADS));
        let handles: Vec<_> = (0..THREADS)
            .map(|_| {
                let start = start.clone();
                let path = path.clone();
                std::thread::spawn(move || {
                    start.wait();
                    let mut conn = rusqlite::Connection::open_in_memory().unwrap();
                    let loaded = load_from(&path, &mut conn);
                    let applied: i64 = conn
                        .query_row("PRAGMA user_version", [], |r| r.get(0))
                        .unwrap();
                    (loaded, applied as usize)
                })
            })
            .collect();
        for handle in handles {
            let (loaded, applied) = handle.join().unwrap();
            assert!(loaded);
            assert_eq!(applied, PersistentEngine::migration_scripts().len());
        }
    }
}

#[test]
fn the_template_key_changes_with_any_input() {
    use crate::persistence::schema::template::key_for;
    let base = key_for("lib-1a2b", 1000, 5, &["a", "b"]);
    assert_eq!(base, key_for("lib-1a2b", 1000, 5, &["a", "b"]));
    assert_ne!(base, key_for("lib-9z", 1000, 5, &["a", "b"]));
    assert_ne!(base, key_for("lib-1a2b", 1001, 5, &["a", "b"]));
    assert_ne!(base, key_for("lib-1a2b", 1000, 6, &["a", "b"]));
    assert_ne!(base, key_for("lib-1a2b", 1000, 5, &["a", "c"]));
    assert_ne!(base, key_for("lib-1a2b", 1000, 5, &["a"]));
}
