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

/// Scenario: a 0.5.0 development library stored a route's usual time over
/// every timed attempt: two full attempts of 2,760 and 2,880 seconds, two
/// partial matches of 2,220 and 2,280, and one ride far short of the route's
/// distance in 1,500.
///
/// Expected behaviour: the upgrade keeps every row and rewrites the stored
/// usual time to the median of the full attempts in the distance band, the
/// figure the route's row prints.
#[test]
fn a_development_library_restores_the_usual_time_over_counted_attempts() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let short_of = version_before(include_str!(
        "../../src/migrations/m20261225_225322_route_usual_time_counted.sql"
    ));
    let usual = |conn: &Connection| -> Option<f64> {
        conn.query_row(
            "SELECT usual_time_s FROM route_catalogue_figures WHERE route_id = 'lap'",
            [],
            |row| row.get(0),
        )
        .unwrap()
    };
    let before = {
        let conn = seed_at_version(&path, short_of);
        conn.execute_batch(
            r#"
            INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                      activity_count)
            VALUES ('lap', 'lap_a0', '["lap_a0","lap_a1","lap_a2","lap_a3","lap_a4"]',
                    'Ride', 5);
            INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                    start_date)
            VALUES ('lap_a0', 'Ride', 0, 0, 0, 0, 1740000000),
                   ('lap_a1', 'Ride', 0, 0, 0, 0, 1740086400),
                   ('lap_a2', 'Ride', 0, 0, 0, 0, 1740172800),
                   ('lap_a3', 'Ride', 0, 0, 0, 0, 1740259200),
                   ('lap_a4', 'Ride', 0, 0, 0, 0, 1740345600);
            INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                          elapsed_time, elevation_gain, sport_type)
            VALUES ('lap_a0', 'Lap', 1740000000, 40000, 2760, 2760, 0, 'Ride'),
                   ('lap_a1', 'Lap', 1740086400, 40000, 2880, 2880, 0, 'Ride'),
                   ('lap_a2', 'Lap', 1740172800, 40000, 2220, 2220, 0, 'Ride'),
                   ('lap_a3', 'Lap', 1740259200, 40000, 2280, 2280, 0, 'Ride'),
                   ('lap_a4', 'Lap', 1740345600, 20000, 1500, 1500, 0, 'Ride');
            INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction,
                                          excluded)
            VALUES ('lap', 'lap_a0', 90, 'same', 0),
                   ('lap', 'lap_a1', 90, 'same', 0),
                   ('lap', 'lap_a2', 60, 'partial', 0),
                   ('lap', 'lap_a3', 60, 'partial', 0),
                   ('lap', 'lap_a4', 90, 'same', 0);
            "#,
        )
        .expect("seed the development library");
        assert_eq!(
            usual(&conn),
            Some(2_280.0),
            "the figure the old rule stored"
        );
        KEPT.map(|table| row_count(&conn, table))
    };

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("upgrade"));

    let conn = Connection::open(&path).unwrap();
    assert_eq!(KEPT.map(|table| row_count(&conn, table)), before);
    assert_eq!(usual(&conn), Some(2_820.0));
}
