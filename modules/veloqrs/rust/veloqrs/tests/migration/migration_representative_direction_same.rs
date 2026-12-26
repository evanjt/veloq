//! Scenario: a library holds a route whose chosen reference was stored as the
//! reverse or a partial overlap, the direction it was measured as against the
//! reference before it, and is opened by this build.
//!
//! Expected behaviour: the reference is the same direction, every other
//! member's direction is kept, and no row is lost. It holds from a database
//! of every shipped release.

use super::migration_support;

use migration_support::*;
use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn seed_route(conn: &Connection) {
    conn.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
         VALUES ('r_held', 'ref', '[\"ref\",\"other\",\"back\"]', 'Ride')",
        [],
    )
    .unwrap();
    for (activity, percentage, direction) in [
        ("ref", 100.0, "reverse"),
        ("other", 95.0, "same"),
        ("back", 90.0, "reverse"),
    ] {
        conn.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES ('r_held', ?1, ?2, ?3)",
            rusqlite::params![activity, percentage, direction],
        )
        .unwrap();
    }
    // A reference held as a partial overlap in a second route, and a member
    // that is the reference of no route.
    conn.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
         VALUES ('r_partial', 'p_ref', '[\"p_ref\"]', 'Ride')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
         VALUES ('r_partial', 'p_ref', 100.0, 'partial')",
        [],
    )
    .unwrap();
}

fn upgrade(path: &Path) -> Connection {
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open"));
    let conn = Connection::open(path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    conn
}

fn direction(conn: &Connection, route: &str, activity: &str) -> String {
    conn.query_row(
        "SELECT direction FROM activity_matches WHERE route_id = ?1 AND activity_id = ?2",
        [route, activity],
        |row| row.get(0),
    )
    .unwrap()
}

fn assert_repaired(conn: &Connection) {
    assert_eq!(direction(conn, "r_held", "ref"), "same");
    assert_eq!(direction(conn, "r_partial", "p_ref"), "same");
    assert_eq!(direction(conn, "r_held", "other"), "same");
    assert_eq!(
        direction(conn, "r_held", "back"),
        "reverse",
        "a member that is no reference keeps its direction"
    );
    let kept: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM activity_matches WHERE route_id IN ('r_held', 'r_partial')",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(kept, 4, "no row is lost");
}

#[test]
fn a_database_from_every_shipped_release_repairs_its_reference_direction() {
    let _serial = super::serial_state();
    for release in RELEASES {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let conn = match release.library {
            Some(library) => {
                let conn = Connection::open(&path).unwrap();
                replay_library(&conn, library);
                conn
            }
            None => seed_at_version(&path, release.user_version),
        };
        seed_route(&conn);
        drop(conn);

        let upgraded = upgrade(&path);
        assert_repaired(&upgraded);
    }
}
