//! Scenario: a library written by each release in the field is opened by this
//! build, which stores each route's climb per kilometre, each activity's sport
//! and each sport's count, so the routes screen looks them up.
//!
//! Expected behaviour: every route, body and activity of the release survives,
//! the stored climb per kilometre is what each representative's body gives,
//! and the stored counts are what counting every activity gives.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const KEPT: [&str; 3] = ["route_groups", "activity_bodies", "activity_metrics"];

#[test]
fn an_upgrade_from_every_release_stores_each_routes_climb_and_each_sports_count() {
    let _serial = super::serial_state();
    let mut upgraded = 0;
    for release in RELEASES.iter().filter(|release| release.library.is_some()) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let before = {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(release.library.unwrap()).unwrap();
            assert!(
                !tables_at(&conn).contains(&"sport_activity_counts".to_string()),
                "{}: the release holds no counts yet",
                release.name
            );
            KEPT.map(|table| row_count(&conn, table))
        };

        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
        engine.load().expect("load");
        drop(engine);

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(
            KEPT.map(|table| row_count(&conn, table)),
            before,
            "{}: every row is kept",
            release.name
        );
        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |row| row.get(0)).unwrap() };
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM (
                    SELECT route_id, climb_per_km FROM route_climb_of
                    WHERE climb_per_km IS NOT NULL
                    EXCEPT SELECT route_id, climb_per_km FROM route_catalogue_figures)"
            ),
            0,
            "{}: every climb a body gives is stored",
            release.name
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM route_catalogue_figures f
                 WHERE f.climb_per_km IS NOT
                       (SELECT c.climb_per_km FROM route_climb_of c WHERE c.route_id = f.route_id)"
            ),
            0,
            "{}: no route stores a climb its body does not give",
            release.name
        );
        let counted = "SELECT sport_type, COUNT(*) FROM activity_metrics GROUP BY sport_type";
        let stored = "SELECT sport_type, n FROM sport_activity_counts";
        assert_eq!(
            count(&format!("SELECT COUNT(*) FROM ({counted} EXCEPT {stored})"))
                + count(&format!("SELECT COUNT(*) FROM ({stored} EXCEPT {counted})")),
            0,
            "{}: the stored counts are the count of every activity",
            release.name
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM activity_sports"),
            count("SELECT COUNT(*) FROM activity_metrics"),
            "{}: every activity's sport is held",
            release.name
        );
        upgraded += 1;
    }
    assert!(upgraded > 0, "a release with a library fixture");
}
