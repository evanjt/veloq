//! The line each activity is drawn with in a whole-collection layer.

use crate::persistence::PersistentEngine;
use crate::persistence::activities::pooled as stored;
use crate::persistence::{activity_lines, codec};
use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;

const METRES_PER_DEGREE: f64 = 111_320.0;

/// A winding track `km` long: a slow drift north with a wide swing east, dense
/// enough that the 100-vertex signature cannot follow it.
fn winding(km: f64, east: f64) -> Vec<GpsPoint> {
    let points = (km * 100.0) as usize;
    (0..points)
        .map(|i| {
            let t = i as f64 / points as f64;
            GpsPoint {
                latitude: 46.5 + t * km / 111.0,
                longitude: 6.6 + east + (t * 90.0).sin() * 0.004 + (t * 400.0).sin() * 0.0004,
                elevation: None,
            }
        })
        .collect()
}

fn library(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("library.db");
    PersistentEngine::new(path.to_str().unwrap()).expect("engine")
}

fn line_of(conn: &Connection, id: &str) -> Option<(Vec<GpsPoint>, i64)> {
    conn.query_row(
        "SELECT polyline, vertex_count FROM activity_lines WHERE activity_id = ?1",
        [id],
        |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, i64>(1)?)),
    )
    .ok()
    .map(|(blob, count)| (codec::decode_polyline(&blob).unwrap_or_default(), count))
}

fn line_rows(conn: &Connection) -> i64 {
    conn.query_row("SELECT count(*) FROM activity_lines", [], |row| row.get(0))
        .unwrap()
}

/// The farthest any of `track` lies from `line`, in metres on a local plane.
fn worst_deviation_m(track: &[GpsPoint], line: &[GpsPoint]) -> f64 {
    let origin = track[0].latitude.to_radians().cos();
    let plane = |p: &GpsPoint| {
        [
            p.longitude * METRES_PER_DEGREE * origin,
            p.latitude * METRES_PER_DEGREE,
        ]
    };
    let segments: Vec<([f64; 2], [f64; 2])> = line
        .windows(2)
        .map(|pair| (plane(&pair[0]), plane(&pair[1])))
        .collect();
    track
        .iter()
        .map(|p| {
            let p = plane(p);
            segments
                .iter()
                .map(|&(a, b)| {
                    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
                    let len2 = dx * dx + dy * dy;
                    let t = if len2 > 0.0 {
                        (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    (p[0] - (a[0] + t * dx)).hypot(p[1] - (a[1] + t * dy))
                })
                .fold(f64::INFINITY, f64::min)
        })
        .fold(0.0, f64::max)
}

/// Scenario: a 30 km track whose signature sits at the 100-vertex cap.
///
/// Expected behaviour: its stored line has more vertices than the cap and
/// stays within 11 m of every point of the track, where the signature strays.
#[test]
fn a_long_track_is_stored_as_a_line_that_stays_on_it() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir);
    let track = winding(30.0, 0.0);
    engine
        .add_activity("long".into(), track.clone(), "Ride".into())
        .unwrap();

    let signature = stored::signature(&engine.db, "long").expect("signature");
    assert_eq!(signature.points.len(), 100, "the signature is at its cap");
    let (line, count) = line_of(&engine.db, "long").expect("an activity_lines row");

    assert!(line.len() > 100, "{} vertices", line.len());
    assert_eq!(count as usize, line.len());
    let drift = worst_deviation_m(&track, &line);
    assert!(drift <= 11.0, "{drift} m from the track");
    assert!(
        worst_deviation_m(&track, &signature.points) > 11.0,
        "the signature is the line that strays, or this measures nothing"
    );
}

#[test]
fn removing_an_activity_removes_its_line_and_storing_a_track_again_replaces_it() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir);
    engine
        .add_activity("a".into(), winding(12.0, 0.0), "Ride".into())
        .unwrap();
    engine
        .add_activity("b".into(), winding(12.0, 0.1), "Ride".into())
        .unwrap();
    let before = line_of(&engine.db, "a").expect("a line").0;

    let moved = winding(12.0, 0.3);
    engine
        .add_activity("a".into(), moved.clone(), "Ride".into())
        .unwrap();
    let after = line_of(&engine.db, "a").expect("a line").0;
    assert_ne!(before, after);
    assert!(worst_deviation_m(&moved, &after) <= 11.0);
    assert_eq!(line_rows(&engine.db), 2);

    engine.remove_activity("a").unwrap();
    assert!(line_of(&engine.db, "a").is_none());
    assert!(line_of(&engine.db, "b").is_some());
}

/// Scenario: a library upgraded from a build that kept no lines holds tracks.
///
/// Expected behaviour: the backfill writes a line for every track, a track too
/// short to draw is settled with an empty line rather than offered again, and a
/// second pass finds nothing owed.
#[test]
fn the_backfill_writes_a_line_for_every_stored_track_once() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir);
    let tracks = [("a", winding(20.0, 0.0)), ("b", winding(9.0, 0.2))];
    for (id, track) in &tracks {
        engine
            .add_activity((*id).into(), track.clone(), "Run".into())
            .unwrap();
    }
    let lone = vec![GpsPoint {
        latitude: 46.5,
        longitude: 6.6,
        elevation: None,
    }];
    engine
        .add_activity("lone".into(), lone, "Run".into())
        .unwrap();
    engine.db.execute("DELETE FROM activity_lines", []).unwrap();

    let written = activity_lines::backfill(&engine.db).unwrap();

    assert_eq!(written, 3);
    for (id, track) in &tracks {
        let (line, _) = line_of(&engine.db, id).expect("a line");
        assert!(worst_deviation_m(track, &line) <= 11.0, "{id}");
    }
    assert_eq!(line_of(&engine.db, "lone").map(|(_, count)| count), Some(0));
    assert_eq!(activity_lines::backfill(&engine.db).unwrap(), 0);
}

/// Scenario: another connection holds the write lock and commits while a
/// backfill batch is reading the tracks it owes lines for.
///
/// Expected behaviour: the batch waits for the lock and writes its lines,
/// rather than failing on a read snapshot the other commit made stale.
#[test]
fn a_backfill_batch_waits_out_a_writer_that_commits_meanwhile() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir);
    engine
        .add_activity("a".into(), winding(20.0, 0.0), "Run".into())
        .unwrap();
    engine.db.execute("DELETE FROM activity_lines", []).unwrap();
    let path = dir.path().join("library.db");

    let (locked_tx, locked_rx) = std::sync::mpsc::channel();
    let other_path = path.clone();
    let writer = std::thread::spawn(move || {
        let other = Connection::open(other_path).unwrap();
        other
            .busy_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        other.execute_batch("BEGIN IMMEDIATE").unwrap();
        other
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS probe (x INTEGER); INSERT INTO probe VALUES (1)",
            )
            .unwrap();
        locked_tx.send(()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(300));
        other.execute_batch("COMMIT").unwrap();
    });
    locked_rx.recv().unwrap();

    let batch = Connection::open(path).unwrap();
    batch
        .busy_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let written = activity_lines::backfill_batch(&batch, 50);
    writer.join().unwrap();

    assert_eq!(written.expect("the batch outlasts the other writer"), 1);
    assert_eq!(line_rows(&batch), 1);
}

#[test]
fn a_stored_line_is_read_back_only_while_it_has_a_line() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir);
    engine
        .add_activity("a".into(), winding(8.0, 0.0), "Ride".into())
        .unwrap();
    engine
        .add_activity(
            "lone".into(),
            vec![GpsPoint {
                latitude: 46.5,
                longitude: 6.6,
                elevation: None,
            }],
            "Ride".into(),
        )
        .unwrap();
    let ids: Vec<String> = ["a", "lone", "absent"].map(String::from).to_vec();

    let lines = activity_lines::lines_for(&engine.db, &ids);

    assert_eq!(lines.keys().collect::<Vec<_>>(), ["a"]);
}
