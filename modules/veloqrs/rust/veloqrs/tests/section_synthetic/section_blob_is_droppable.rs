//! Scenario: the cached section geometry is cleared, the way a "clear cache"
//! must be free to clear it, and the catalogue is read again.
//! Expected behaviour: a section whose provenance is `exact` rebuilds its line
//! from the stored triple against the stored stream, so clearing the blob
//! costs nothing. A section with no triple has nothing to rebuild from and
//! loads empty rather than taking the rest of the catalogue down with it.

#![cfg(feature = "synthetic")]

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::SectionConfig;
use tracematch::scenarios::{LifecycleActivity, LifecycleConfig, LifecycleCorpus};
use veloqrs::PersistentEngine;

fn corpus() -> Vec<LifecycleActivity> {
    LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 40,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        parallel_street_count: 2,
        ..LifecycleConfig::default()
    })
    .through_a()
    .into_iter()
    .cloned()
    .collect()
}

fn detected() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("droppable.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_section_config(SectionConfig {
            ..Default::default()
        })
        .expect("config accepted");

    for activity in corpus() {
        engine
            .add_activity(
                activity.id.clone(),
                activity.gps_points.clone(),
                activity.sport_type.clone(),
            )
            .expect("add_activity");
        engine
            .update_activity_metadata(
                &activity.id,
                Some(activity.start_date_unix),
                None,
                None,
                None,
            )
            .expect("update_activity_metadata");
    }

    let handle = engine.detect_sections_background();
    let (sections, processed) = handle.recv().expect("the detect ran");
    engine.apply_sections(sections).expect("apply_sections");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save_processed_activity_ids");

    (dir, engine)
}

fn exact_ids(db: &Connection) -> Vec<String> {
    let mut stmt = db
        .prepare(
            "SELECT id FROM sections
             WHERE geometry_source = 'exact' AND disabled = 0
             ORDER BY id",
        )
        .expect("prepare");
    stmt.query_map([], |row| row.get::<_, String>(0))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("rows")
}

/// Everything a "clear cache" is allowed to drop from the sections table.
fn clear_geometry_cache(db: &Connection) {
    db.execute(
        "UPDATE sections SET polyline_blob = NULL, polyline_json = NULL",
        [],
    )
    .expect("clear the cached geometry");
}

#[test]
fn clearing_the_blob_keeps_a_named_exact_corridor_resolved() {
    let (dir, mut engine) = detected();
    let path = dir.path().join("droppable.db");
    let db = Connection::open(&path).expect("open");
    let id = exact_ids(&db).into_iter().next().expect("exact section");
    engine
        .set_section_name(&id, Some("Col des Planches"))
        .expect("name corridor");
    assert_eq!(
        engine.get_named_corridors()[0].section_id.as_deref(),
        Some(id.as_str())
    );
    drop(engine);

    clear_geometry_cache(&db);
    db.execute(
        "UPDATE sections SET bounds_min_lat = NULL, bounds_max_lat = NULL,
                bounds_min_lng = NULL, bounds_max_lng = NULL WHERE id = ?",
        [&id],
    )
    .expect("clear cached bounds");

    let mut reopened = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    reopened.load().expect("load after clear");
    assert_eq!(
        reopened.get_named_corridors()[0].section_id.as_deref(),
        Some(id.as_str()),
        "the named intent lost its exact section after the cache was cleared"
    );
    let summary = reopened
        .get_section_summaries()
        .into_iter()
        .find(|s| s.id == id)
        .expect("named summary");
    assert_eq!(summary.name.as_deref(), Some("Col des Planches"));

    reopened
        .disable_section(&id)
        .expect("disable named section");
    let hidden = reopened
        .get_all_section_summaries(None)
        .into_iter()
        .find(|section| section.id == id)
        .expect("hidden summary");
    assert_eq!(hidden.name.as_deref(), Some("Col des Planches"));
}
