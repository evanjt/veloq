//! Baseline geometry for sections that pre-date the ledger.
//!
//! A live install arrives at the history tables with a full catalogue and an
//! empty ledger, so the first change to any section has no prior to sit beside.
//! The upgrade seeds one: the section's current line as version 1, backdated to
//! its earliest member ride, recorded as a consensus line with no
//! representative triple because the detector that cut it never stored one.

use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

use crate::migration_support::seed_at_version;

/// Epoch seconds, well before any plausible upgrade day.
const RIDE_ONE: i64 = 1_600_000_000;
const RIDE_TWO: i64 = 1_610_000_000;

fn synthetic_polyline_json(offset: f64) -> String {
    let points: Vec<serde_json::Value> = (0..12)
        .map(|i| {
            serde_json::json!({
                "latitude": 40.0 + offset + f64::from(i) * 0.000_1,
                "longitude": 5.0 + f64::from(i) * 0.000_1,
                "elevation": serde_json::Value::Null,
            })
        })
        .collect();
    serde_json::to_string(&points).expect("encode polyline")
}

fn seed_populated_v12(path: &Path) {
    let conn = seed_at_version(path, 12);
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
         VALUES ('a1', 'Ride', 40.0, 40.1, 5.0, 5.1, ?)",
        [RIDE_ONE],
    )
    .expect("insert first activity");
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
         VALUES ('a2', 'Ride', 40.0, 40.1, 5.0, 5.1, ?)",
        [RIDE_TWO],
    )
    .expect("insert second activity");

    for (id, offset) in [("s_old_one", 0.0), ("s_old_two", 0.01)] {
        conn.execute(
            "INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters)
             VALUES (?, 'auto', 'Ride', ?, 1200.0)",
            rusqlite::params![id, synthetic_polyline_json(offset)],
        )
        .expect("insert section");
    }
    conn.execute(
        "INSERT INTO section_activities (section_id, activity_id, start_index, end_index)
         VALUES ('s_old_one', 'a2', 0, 10), ('s_old_one', 'a1', 0, 10),
                ('s_old_two', 'a2', 0, 10)",
        [],
    )
    .expect("insert junction rows");
}

fn upgrade(path: &Path) {
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open engine"));
}

fn baseline_rows(conn: &Connection) -> Vec<(String, i64, String, i64, Option<String>)> {
    let mut stmt = conn
        .prepare(
            "SELECT section_id, version, created_at, milestone, source
             FROM section_geometry ORDER BY section_id",
        )
        .expect("prepare geometry read");
    stmt.query_map([], |row| {
        Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
        ))
    })
    .expect("query geometry")
    .collect::<Result<Vec<_>, _>>()
    .expect("collect geometry")
}

#[test]
fn upgrade_seeds_one_backdated_consensus_version_per_section() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    seed_populated_v12(&path);
    upgrade(&path);

    let conn = Connection::open(&path).expect("reopen");
    let rows = baseline_rows(&conn);
    assert_eq!(
        rows.len(),
        2,
        "both pre-ledger sections need a birth geometry"
    );

    // s_old_one rides both activities, s_old_two only the later one.
    for (section_id, version, created_at, milestone, source) in &rows {
        assert_eq!(*version, 1, "{section_id} baseline must be version 1");
        assert_eq!(*milestone, 1, "{section_id} baseline must be a milestone");
        assert_eq!(source.as_deref(), Some("consensus"));
        let expected = match section_id.as_str() {
            "s_old_one" => "2020-09-13",
            _ => "2021-01-07",
        };
        assert!(
            created_at.starts_with(expected),
            "{section_id} geometry is stamped {created_at}, not its earliest member ride"
        );
    }

    let triples: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM section_geometry
             WHERE rep_activity_id IS NOT NULL OR rep_start_index IS NOT NULL
                OR rep_end_index IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .expect("count triples");
    assert_eq!(
        triples, 0,
        "a corridor-era line belongs to no single activity, so it must claim no triple"
    );
}

#[test]
fn a_second_open_seeds_nothing_further() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    seed_populated_v12(&path);
    upgrade(&path);
    upgrade(&path);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(baseline_rows(&conn).len(), 2);
    let events: i64 = conn
        .query_row("SELECT COUNT(*) FROM section_history", [], |row| row.get(0))
        .expect("count events");
    assert_eq!(
        events, 2,
        "the seeding hook ran twice and doubled the ledger"
    );
}

/// Scenario: a database whose `section_geometry` was created before the
/// provenance columns, which only the ALTER path in
/// `ensure_section_geometry_provenance` can repair.
/// Expected behaviour: the column arrives and accepts the values the CHECK
/// allows.
#[test]
fn a_geometry_table_without_source_is_altered_on_open() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    {
        let conn = seed_at_version(&path, 16);
        conn.execute(
            "CREATE TABLE section_geometry (
                 section_id TEXT NOT NULL,
                 version INTEGER NOT NULL,
                 created_at TEXT NOT NULL DEFAULT (datetime('now')),
                 encoding INTEGER NOT NULL DEFAULT 1,
                 blob BLOB NOT NULL,
                 milestone INTEGER NOT NULL DEFAULT 0,
                 rep_activity_id TEXT,
                 rep_start_index INTEGER,
                 rep_end_index INTEGER,
                 PRIMARY KEY (section_id, version))",
            [],
        )
        .expect("create pre-provenance geometry table");
        conn.execute(
            "INSERT INTO section_geometry (section_id, version, blob)
             VALUES ('s_old', 1, x'00')",
            [],
        )
        .expect("insert pre-provenance row");
        assert!(
            conn.prepare("SELECT source FROM section_geometry LIMIT 0")
                .is_err(),
            "the seed must genuinely lack the column, or this test proves nothing"
        );
    }
    upgrade(&path);

    let conn = Connection::open(&path).expect("reopen");
    let existing: Option<String> = conn
        .query_row(
            "SELECT source FROM section_geometry WHERE section_id = 's_old'",
            [],
            |row| row.get(0),
        )
        .expect("read the added column");
    assert!(existing.is_none(), "an existing row is unstated provenance");

    conn.execute(
        "INSERT INTO section_geometry (section_id, version, blob, source)
         VALUES ('s_new', 1, x'00', 'consensus')",
        [],
    )
    .expect("the added column must be writable");
    conn.execute(
        "INSERT INTO section_geometry (section_id, version, blob, source)
         VALUES ('s_bad', 1, x'00', 'nonsense')",
        [],
    )
    .expect_err("the CHECK must survive the ALTER");
}

fn track_point(index: u32) -> veloqrs::GpsPoint {
    veloqrs::GpsPoint {
        latitude: 40.5 + f64::from(index) * 0.000_2,
        longitude: 5.5 + f64::from(index) * 0.000_15,
        elevation: None,
    }
}

fn line_json(points: &[veloqrs::GpsPoint]) -> String {
    serde_json::to_string(points).expect("encode line")
}

/// Scenario: a 0.3.x section whose stored line is a contiguous slice of its
/// representative ride's stream, beside one that was averaged across rides and
/// sits on no stream.
/// Expected behaviour: the first baseline names the ride and the half-open
/// range it was cut from and is exact; the second stays a consensus line with
/// no triple.
#[test]
fn a_line_that_is_a_slice_of_its_representative_ride_is_seeded_exact() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    {
        let conn = seed_at_version(&path, 12);
        conn.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES ('ride', 'Ride', 40.0, 41.0, 5.0, 6.0, ?)",
            [RIDE_ONE],
        )
        .expect("insert activity");
        let track: Vec<_> = (0..40).map(track_point).collect();
        conn.execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES ('ride', ?, 40)",
            [veloqrs::persistence::codec::serialize_track_points(&track)],
        )
        .expect("insert track");

        let averaged: Vec<_> = track[10..20]
            .iter()
            .map(|p| veloqrs::GpsPoint {
                latitude: p.latitude + 0.000_05,
                ..*p
            })
            .collect();
        for (id, line) in [
            ("s_sliced", line_json(&track[10..20])),
            ("s_averaged", line_json(&averaged)),
        ] {
            conn.execute(
                "INSERT INTO sections
                     (id, section_type, sport_type, polyline_json, distance_meters,
                      representative_activity_id)
                 VALUES (?, 'auto', 'Ride', ?, 300.0, 'ride')",
                rusqlite::params![id, line],
            )
            .expect("insert section");
        }
    }
    upgrade(&path);

    let conn = Connection::open(&path).expect("reopen");
    let read = |id: &str| -> (
        String,
        Option<String>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
    ) {
        conn.query_row(
            "SELECT source, rep_activity_id, rep_start_index, rep_end_index, point_count
             FROM section_geometry WHERE section_id = ? AND version = 1",
            [id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .expect("baseline row")
    };

    assert_eq!(
        read("s_sliced"),
        (
            "exact".to_string(),
            Some("ride".to_string()),
            Some(10),
            Some(20),
            Some(40)
        ),
    );
    assert_eq!(
        read("s_averaged"),
        ("consensus".to_string(), None, None, None, None)
    );
}
