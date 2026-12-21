use tempfile::TempDir;
use tracematch::GpsPoint;

use super::PersistentEngine;

fn track(latitude: f64) -> Vec<GpsPoint> {
    (0..30)
        .map(|index| GpsPoint::new(latitude + f64::from(index) * 0.0001, 7.0))
        .collect()
}

fn open_loaded(path: &str) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path).unwrap();
    engine.load().unwrap();
    engine
}

#[test]
fn test_reopen_marks_stored_ungrouped_activity_dirty() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();

    {
        let mut engine = open_loaded(path);
        engine
            .add_activity("first".into(), track(46.0), "Ride".into())
            .unwrap();
        assert_eq!(engine.get_groups().len(), 1);
        engine
            .add_activity("later".into(), track(46.0), "Ride".into())
            .unwrap();
        assert!(engine.groups_are_dirty());
        assert!(
            engine
                .groups
                .iter()
                .all(|group| !group.activity_ids.contains(&"later".to_string()))
        );
        assert_eq!(
            engine
                .db
                .query_row("SELECT COUNT(*) FROM signatures", [], |row| row
                    .get::<_, i64>(0))
                .unwrap(),
            2
        );
    }

    let mut engine = open_loaded(path);
    assert!(engine.groups_are_dirty());
    assert!(
        engine
            .get_groups()
            .iter()
            .any(|group| group.activity_ids.iter().any(|id| id == "later"))
    );
}
