//! Scenario: a library written by each release in the field is opened by this
//! build, which starts each route's history.
//!
//! Expected behaviour: every route of two activities or more holds one
//! baseline row, dated to the upgrade, with its members, count, reference and
//! typed name then, and nothing before it. A group of one holds none, and
//! every route row is kept.

use super::migration_support::*;
use rusqlite::Connection;
use std::collections::BTreeMap;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

/// Each route of two activities or more as the release stored it: its
/// members as stored, its reference and its typed name.
type Routes = BTreeMap<String, (String, String, Option<String>)>;

fn routes(conn: &Connection) -> Routes {
    conn.prepare(
        "SELECT g.id, g.activity_ids, g.representative_id,
                (SELECT custom_name FROM route_names n WHERE n.route_id = g.id)
         FROM route_groups g WHERE json_array_length(g.activity_ids) >= 2",
    )
    .unwrap()
    .query_map([], |row| {
        Ok((row.get(0)?, (row.get(1)?, row.get(2)?, row.get(3)?)))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

/// A 0.3.x library holding a route of three rides, named, and one of one.
fn seeded_route_groups(conn: &Connection) {
    conn.execute_batch(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
         VALUES ('old-route-1', 'ride-2', '[\"ride-1\",\"ride-2\",\"ride-3\"]', 'Ride'),
                ('old-route-2', 'ride-4', '[\"ride-4\"]', 'Ride');
         INSERT INTO route_names (route_id, custom_name) VALUES ('old-route-1', 'Harbour loop');",
    )
    .unwrap();
}

#[test]
fn an_upgrade_from_every_release_starts_each_routes_history_from_one_baseline() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let (before, groups) = {
            let conn = match release.library {
                Some(library) => {
                    let conn = Connection::open(&path).unwrap();
                    conn.execute_batch(library).unwrap();
                    conn
                }
                None => {
                    let conn = seed_at_version(&path, release.user_version);
                    seeded_route_groups(&conn);
                    conn
                }
            };
            assert!(
                !tables_at(&conn).contains(&"route_history".to_string()),
                "{}: the release holds no route history",
                release.name
            );
            (routes(&conn), row_count(&conn, "route_groups"))
        };
        assert!(!before.is_empty(), "{}: a route to start", release.name);

        drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(
            row_count(&conn, "route_groups"),
            groups,
            "{}: every route row is kept",
            release.name
        );
        let baselines: Routes = conn
            .prepare(
                "SELECT route_id, json_extract(details, '$.activities_in'),
                        json_extract(details, '$.reference.after'),
                        json_extract(details, '$.name.after')
                 FROM route_history
                 WHERE kind = 'baseline' AND actor = 'upgrade'
                   AND json_extract(details, '$.count.after')
                       = json_array_length(details, '$.activities_in')",
            )
            .unwrap()
            .query_map([], |row| {
                Ok((row.get(0)?, (row.get(1)?, row.get(2)?, row.get(3)?)))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            baselines, before,
            "{}: one baseline per route",
            release.name
        );
        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |row| row.get(0)).unwrap() };
        assert_eq!(
            count("SELECT COUNT(*) FROM route_history"),
            before.len() as i64,
            "{}: nothing before the baseline is written",
            release.name
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM route_history h, json_each(h.details, '$.activities_in') m
                 WHERE NOT EXISTS (SELECT 1 FROM route_history_activity a
                                   WHERE a.history_id = h.id AND a.activity_id = m.value)"
            ),
            0,
            "{}: every member is found through the activity index",
            release.name
        );
    }
}
