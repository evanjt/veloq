use super::{Change, write_on};
use crate::persistence::PersistentEngine;
use crate::persistence::activities::pooled::changes_of;
use crate::persistence::job_runs::RunKey;
use crate::persistence::record_backup::collect_record_payload;
use tempfile::TempDir;
use tracematch::GpsPoint;

fn library(dir: &TempDir, name: &str) -> PersistentEngine {
    PersistentEngine::new(dir.path().join(name).to_str().unwrap()).unwrap()
}

fn track() -> Vec<GpsPoint> {
    (0..20)
        .map(|i| GpsPoint {
            latitude: 46.2 + f64::from(i) * 0.000_1,
            longitude: 7.3 + f64::from(i) * 0.000_1,
            elevation: None,
        })
        .collect()
}

fn figure_change(activity_id: &str, before: &str, after: &str) -> Change {
    Change {
        activity_id: activity_id.to_string(),
        event: "figure_changed".to_string(),
        field: Some("distance".to_string()),
        before_value: Some(before.to_string()),
        after_value: Some(after.to_string()),
        source: Some("intervals".to_string()),
        actor: Some("sync".to_string()),
        details: Some(serde_json::json!({"unit": "m"})),
        ..Change::default()
    }
}

fn count(engine: &PersistentEngine, sql: &str) -> i64 {
    engine.db.query_row(sql, [], |row| row.get(0)).unwrap()
}

/// Two changes to a removed activity, one written by a run, survive the
/// removal, travel in a record backup restored twice to a fresh library, and
/// go with a sign-out.
#[test]
fn an_activity_history_outlives_its_activity_and_travels_in_a_record_backup() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir, "source.db");
    engine
        .add_activity("ride-a1".to_string(), track(), "Ride".to_string())
        .unwrap();
    let run = RunKey::mint();
    write_on(
        &engine.db,
        Some(&run),
        &figure_change("ride-a1", "41000", "41250"),
    )
    .unwrap();
    write_on(
        &engine.db,
        None,
        &figure_change("ride-a1", "41250", "41300"),
    )
    .unwrap();

    engine.remove_activity("ride-a1").unwrap();
    let kept = changes_of(&engine.db, "ride-a1").unwrap();
    assert_eq!(kept.len(), 3, "a removal took the activity's history");
    assert_eq!(kept[0].change.event, "removed");
    assert_eq!(kept[1].change.after_value.as_deref(), Some("41300"));
    assert_eq!(kept[2].run_key.as_deref(), Some(run.as_str()));

    let record = serde_json::to_string(&collect_record_payload(&engine.db).unwrap()).unwrap();
    let mut fresh = library(&dir, "fresh.db");
    fresh.restore_record_json(&record).unwrap();
    fresh.restore_record_json(&record).unwrap();
    let restored = changes_of(&fresh.db, "ride-a1").unwrap();
    assert_eq!(
        restored.iter().map(|row| &row.change).collect::<Vec<_>>(),
        kept.iter().map(|row| &row.change).collect::<Vec<_>>(),
        "a restore lost or repeated a change"
    );
    assert_eq!(
        restored.iter().map(|row| &row.at).collect::<Vec<_>>(),
        kept.iter().map(|row| &row.at).collect::<Vec<_>>(),
    );
    assert!(restored.iter().all(|row| row.run_key.is_none()));
    assert_eq!(count(&fresh, "SELECT COUNT(*) FROM removed_rides"), 0);

    engine.clear().unwrap();
    assert_eq!(count(&engine, "SELECT COUNT(*) FROM activity_history"), 0);
}

/// Scenario: a change was written under a key that later joined another ride.
///
/// Expected behaviour: the ride that stays lists it with its own, newest first.
#[test]
fn a_joined_ride_lists_the_changes_written_under_the_key_that_went() {
    let dir = TempDir::new().unwrap();
    let engine = library(&dir, "joined.db");
    write_on(&engine.db, None, &figure_change("ride-gone", "100", "110")).unwrap();
    write_on(&engine.db, None, &figure_change("ride-kept", "200", "210")).unwrap();
    write_on(&engine.db, None, &figure_change("ride-else", "300", "310")).unwrap();
    crate::persistence::ride_sources::record_merge(&engine.db, "ride-gone", "ride-kept").unwrap();

    let listed: Vec<String> = changes_of(&engine.db, "ride-kept")
        .unwrap()
        .into_iter()
        .map(|row| row.change.activity_id)
        .collect();

    assert_eq!(listed, ["ride-kept", "ride-gone"]);
}

/// Scenario: a ride that stays holds a change written under the copy that joined it, and the
/// library is backed up and restored into a fresh one.
///
/// Expected behaviour: the restored ride lists the change once, as the live one did.
#[test]
fn a_restored_joined_ride_lists_the_changes_written_under_the_key_that_went() {
    let dir = TempDir::new().unwrap();
    let engine = library(&dir, "joined_source.db");
    write_on(&engine.db, None, &figure_change("ride-gone", "100", "110")).unwrap();
    write_on(&engine.db, None, &figure_change("ride-kept", "200", "210")).unwrap();
    crate::persistence::ride_sources::record_merge(&engine.db, "ride-gone", "ride-kept").unwrap();

    let record = serde_json::to_string(&collect_record_payload(&engine.db).unwrap()).unwrap();
    let mut fresh = library(&dir, "joined_fresh.db");
    fresh.restore_record_json(&record).unwrap();
    fresh.restore_record_json(&record).unwrap();

    let listed: Vec<String> = changes_of(&fresh.db, "ride-kept")
        .unwrap()
        .into_iter()
        .map(|row| row.change.activity_id)
        .collect();
    assert_eq!(listed, ["ride-kept", "ride-gone"]);
}
