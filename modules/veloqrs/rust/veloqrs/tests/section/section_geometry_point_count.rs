//! Scenario: a stored geometry version has lost its cached blob and has to be
//! re-sliced from its reference triple, and the stream behind that triple may
//! have been replaced by a sync since the version was recorded.
//! Expected behaviour: the version remembers the point count of the stream it
//! was cut from. An equal count re-slices, a different or unknown count is
//! refused, because a plausible wrong line renders as real geometry.
//!
//! Coordinates here are synthetic.

use rusqlite::{Connection, OptionalExtension, params};
use std::path::Path;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::codec;

use crate::migration_support::{latest_version, seed_at_version};

const SID: &str = "s_versioned";
const POINTS: u32 = 40;

fn track(points: u32, shift: f64) -> Vec<GpsPoint> {
    (0..points)
        .map(|i| GpsPoint {
            latitude: 46.0 + shift + f64::from(i) * 0.000_1,
            longitude: 7.0 + shift,
            elevation: None,
        })
        .collect()
}

/// A current-schema database holding one stored stream and one exact
/// geometry version sliced from it. Returns the directory, which the caller
/// has to hold, and the version number.
fn library() -> (TempDir, std::path::PathBuf, i64) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("count.db");
    drop(seed_at_version(&path, latest_version()));

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .add_activity("a1".into(), track(POINTS, 0.0), "Ride".into())
        .expect("add_activity");
    let line = track(POINTS, 0.0)[0..12].to_vec();
    let version = engine
        .record_section_geometry(SID, &line, true, Some(("a1", 0, 12, false)))
        .expect("record a version");
    drop(engine);

    (dir, path, version)
}

fn open(path: &Path) -> Connection {
    Connection::open(path).expect("open")
}

fn clear_version_blob(conn: &Connection) {
    conn.execute(
        "UPDATE section_geometry SET blob = X'' WHERE section_id = ?",
        params![SID],
    )
    .expect("empty the version blob");
}

fn replace_track(conn: &Connection, points: &[GpsPoint]) {
    conn.execute(
        "UPDATE gps_tracks SET track_data = ?, point_count = ? WHERE activity_id = 'a1'",
        params![codec::serialize_track_points(points), points.len() as i64],
    )
    .expect("replace the stream");
}

fn stored_count(conn: &Connection, section_id: &str) -> Option<i64> {
    conn.query_row(
        "SELECT point_count FROM section_geometry WHERE section_id = ? AND version = 1",
        params![section_id],
        |row| row.get(0),
    )
    .expect("the version row")
}

fn restore(path: &Path, version: i64) -> Option<Vec<GpsPoint>> {
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine.section_geometry_polyline(SID, version)
}

#[test]
fn a_version_re_sliced_from_an_unchanged_track_restores_the_same_line() {
    let (_dir, path, version) = library();
    clear_version_blob(&open(&path));

    let restored = restore(&path, version).expect("the triple still indexes its stream");
    assert_eq!(restored, track(POINTS, 0.0)[0..12].to_vec());
}

#[test]
fn a_version_whose_track_was_replaced_is_reported_unrestorable() {
    let (_dir, path, version) = library();
    {
        let conn = open(&path);
        replace_track(&conn, &track(POINTS + 5, 0.0));
        clear_version_blob(&conn);
    }

    assert!(
        restore(&path, version).is_none(),
        "a re-slice over a replaced stream is a different line, not a restore"
    );
}

#[test]
fn a_quantisation_only_rewrite_still_restores() {
    let (_dir, path, version) = library();
    {
        let conn = open(&path);
        replace_track(&conn, &track(POINTS, 0.000_001));
        clear_version_blob(&conn);
    }

    let restored = restore(&path, version).expect("same count, same stream");
    assert_eq!(restored.len(), 12);
}

/// Scenario: a database written before the column existed opens on this build.
/// Expected behaviour: every version whose stream is still stored gets its
/// count from that stream, and one whose stream is gone stays unverifiable.
#[test]
fn the_upgrade_backfills_the_count_from_the_stored_track() {
    let (_dir, path, _) = library();
    {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine
            .record_section_geometry(
                "s_orphaned",
                &track(12, 0.5),
                false,
                Some(("gone", 0, 12, false)),
            )
            .expect("record a version over a missing stream");
    }
    {
        let conn = open(&path);
        conn.execute("ALTER TABLE section_geometry DROP COLUMN point_count", [])
            .expect("drop the column");
    }

    drop(PersistentEngine::new(path.to_str().unwrap()).expect("reopen"));

    let conn = open(&path);
    assert_eq!(stored_count(&conn, SID), Some(i64::from(POINTS)));
    assert_eq!(stored_count(&conn, "s_orphaned"), None);
}

#[test]
fn a_quarantine_salvage_carries_the_count_across() {
    let (_dir, source, _) = library();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("fresh.db");
    {
        let engine = PersistentEngine::new(path.to_str().unwrap()).expect("fresh engine");
        let counts = engine.salvage_ledger_from(source.to_str().unwrap());
        assert_eq!(counts.geometry, 1);
    }

    let count: Option<i64> = open(&path)
        .query_row(
            "SELECT point_count FROM section_geometry WHERE section_id = ?",
            params![SID],
            |row| row.get(0),
        )
        .optional()
        .expect("query")
        .flatten();
    assert_eq!(count, Some(i64::from(POINTS)));
}

/// Scenario: a sync sends an activity a fuller track under the id an exact
/// version was cut from.
/// Expected behaviour: the version keeps the line it was cut from, and takes
/// it from the old track when that track returns.
#[test]
fn a_fuller_track_arriving_keeps_the_line_cut_from_the_old_one() {
    let (_dir, path, version) = library();
    {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine
            .add_activities_batch(vec![(
                "a1".into(),
                track(POINTS + 5, 0.0),
                "Ride".into(),
            )])
            .expect("a fuller copy arrives");
    }

    let kept = restore(&path, version).expect("the line was stored before the replace");
    assert_eq!(kept, track(POINTS, 0.0)[0..12].to_vec());
    let source: String = open(&path)
        .query_row(
            "SELECT source FROM section_geometry WHERE section_id = ?",
            params![SID],
            |row| row.get(0),
        )
        .expect("the version row");
    assert_eq!(source, "orphaned");

    {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine
            .add_activities_batch(vec![("a1".into(), track(POINTS, 0.0), "Ride".into())])
            .expect("the first track returns");
    }
    let conn = open(&path);
    let (source, blob_len): (String, i64) = conn
        .query_row(
            "SELECT source, length(blob) FROM section_geometry WHERE section_id = ?",
            params![SID],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the version row");
    assert_eq!((source.as_str(), blob_len), ("exact", 0));
}

#[test]
fn an_identical_track_arriving_again_leaves_the_version_exact() {
    let (_dir, path, _) = library();
    {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine
            .add_activities_batch(vec![("a1".into(), track(POINTS, 0.0), "Ride".into())])
            .expect("the same track arrives");
    }
    let (source, blob_len): (String, i64) = open(&path)
        .query_row(
            "SELECT source, length(blob) FROM section_geometry WHERE section_id = ?",
            params![SID],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the version row");
    assert_eq!((source.as_str(), blob_len), ("exact", 0));
}
