//! Scenario: a library written by each release in the field is opened by this
//! build, which adds the stored route figures the filters are drawn over.
//!
//! Expected behaviour: every route, attempt and match of the release survives,
//! every route has its figures row, and the figures and sports stored equal
//! what the routes' attempts give when folded.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const KEPT: [&str; 3] = ["route_groups", "activity_metrics", "activity_matches"];

#[test]
fn an_upgrade_from_every_release_keeps_every_row_and_stores_each_routes_figures() {
    let _serial = super::serial_state();
    let mut upgraded = 0;
    for release in RELEASES.iter().filter(|release| release.library.is_some()) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let before = {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(release.library.unwrap()).unwrap();
            assert!(
                !tables_at(&conn).contains(&"route_catalogue_figures".to_string()),
                "{}: the release holds no figures yet",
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
            count("SELECT COUNT(*) FROM route_catalogue_figures"),
            count("SELECT COUNT(*) FROM route_groups"),
            "{}: a figures row for every route",
            release.name
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM (
                    SELECT route_id, usual_time_s, length_m FROM route_figures_of
                    EXCEPT SELECT route_id, usual_time_s, length_m FROM route_catalogue_figures)"
            ),
            0,
            "{}: the stored figures are the fold",
            release.name
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM (
                    SELECT sport_type, route_id FROM route_sports_of
                    EXCEPT SELECT sport_type, route_id FROM route_counted_sports)"
            ),
            0,
            "{}: the stored sports are the fold",
            release.name
        );
        upgraded += 1;
    }
    assert!(upgraded > 0, "a release with a library fixture");
}
