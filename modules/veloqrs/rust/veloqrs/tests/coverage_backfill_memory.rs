//! What measuring section coverage costs in live memory.
//!
//! Scenario: a library of 450 activities, each with a stored track of 2,000
//! fixes, and one section whose 450 portions are all unmeasured.
//! Expected behaviour: the backfill decodes the tracks a chunk at a time, so
//! its peak holds about one chunk of decoded tracks and not the whole library.
//! Decoding every track before measuring any row peaks at all 450 and fails
//! this.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::path::PathBuf;

use rusqlite::{Connection, params};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

/// The decoded tracks the backfill holds at once, the chunk it reads per pass.
const CHUNK_TRACKS: usize = 150;
const ACTIVITIES: usize = 451;
const FIXES: u32 = 2_000;

// Live and peak bytes are counted per thread, so the measurement is
// deterministic while the harness runs other tests. The backfill reads its
// tracks on the calling thread, so its allocations are all on this one.
// Const-initialised and Drop-free, so the counter never allocates.
thread_local! {
    static LIVE_BYTES: Cell<isize> = const { Cell::new(0) };
    static PEAK_BYTES: Cell<isize> = const { Cell::new(0) };
}

fn add_bytes(delta: isize) {
    let _ = LIVE_BYTES.try_with(|live| {
        let now = live.get() + delta;
        live.set(now);
        let _ = PEAK_BYTES.try_with(|peak| peak.set(peak.get().max(now)));
    });
}

struct Counting;

#[allow(
    unsafe_code,
    reason = "the counting allocator is an unsafe impl of GlobalAlloc"
)]
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        add_bytes(layout.size() as isize);
        unsafe { System.alloc(layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        add_bytes(layout.size() as isize);
        unsafe { System.alloc_zeroed(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        add_bytes(-(layout.size() as isize));
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        add_bytes(new_size as isize - layout.size() as isize);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// Peak live bytes `f` adds above what was live when it started.
fn peak_above_start<R>(f: impl FnOnce() -> R) -> (R, isize) {
    let start = LIVE_BYTES.with(|live| live.get());
    PEAK_BYTES.with(|peak| peak.set(start));
    let out = f();
    (out, PEAK_BYTES.with(|peak| peak.get()) - start)
}

/// Eight fixes of a straight run, the section's line.
fn line() -> Vec<GpsPoint> {
    (0..8)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0009,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

/// A track of `FIXES` fixes running past the line's end.
fn track() -> Vec<GpsPoint> {
    (0..FIXES)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.00001,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

/// Creates the schema, then writes the activities, their tracks, the section
/// and every unmeasured portion by hand, so the library is built without the
/// detector.
fn seed(dir: &TempDir) -> PathBuf {
    let path = dir.path().join("coverage_memory.db");
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("engine"));

    let mut db = Connection::open(&path).expect("raw open");
    let polyline = veloqrs::persistence::codec::serialize_points(&line()).expect("line");
    let blob = veloqrs::persistence::codec::serialize_points(&track()).expect("track");
    let tx = db.transaction().expect("transaction");
    {
        let mut activity = tx
            .prepare(
                "INSERT INTO activities
                     (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                      start_date, name, distance_meters, duration_secs)
                 VALUES (?1, 'Ride', 46.0, 46.1, 7.0, 7.1, ?2, ?3, 1000.0, 300)",
            )
            .expect("prepare activity");
        let mut track = tx
            .prepare(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?, ?, ?)",
            )
            .expect("prepare track");
        for n in 0..ACTIVITIES {
            let id = format!("a{n}");
            let start = 1_767_225_600 + i64::try_from(n).expect("index");
            activity
                .execute(params![&id, start, format!("Ride {n}")])
                .expect("activity");
            track.execute(params![&id, &blob, FIXES]).expect("track");
        }
    }
    tx.execute(
        "INSERT INTO sections
             (id, section_type, name, sport_type, polyline_blob, distance_meters,
              representative_activity_id, created_at, visit_count,
              bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
         VALUES ('s1', 'auto', 'S', 'Ride', ?, 1000.0, 'a0',
                 '2026-01-01T00:00:00Z', 0, 46.0, 46.1, 7.0, 7.1)",
        params![polyline],
    )
    .expect("section");
    {
        let mut portion = tx
            .prepare(
                "INSERT INTO section_activities
                     (section_id, activity_id, direction, start_index, end_index, distance_meters)
                 VALUES ('s1', ?, 'same', 0, ?, 1000.0)",
            )
            .expect("prepare portion");
        for n in 0..ACTIVITIES {
            portion
                .execute(params![format!("a{n}"), FIXES])
                .expect("portion");
        }
    }
    tx.commit().expect("commit");
    path
}

#[test]
fn a_backfill_peaks_at_about_one_chunk_of_tracks() {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");

    let (looked_at, peak) = peak_above_start(|| engine.backfill_section_coverage());
    assert_eq!(looked_at, ACTIVITIES);

    // Every portion is measured, including those in the last, partial chunk.
    let db = Connection::open(&path).expect("raw open");
    let measured: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE coverage > 0.99",
            [],
            |row| row.get(0),
        )
        .expect("count measured");
    assert_eq!(measured, i64::try_from(ACTIVITIES).expect("count"));

    // One chunk of decoded tracks, with a quarter over for the section lines,
    // the rows and the statements the pass holds beside them.
    let one_track = FIXES as usize * std::mem::size_of::<GpsPoint>();
    let bound = CHUNK_TRACKS * one_track * 5 / 4;
    assert!(
        (peak as usize) < bound,
        "a backfill over {ACTIVITIES} tracks peaked at {peak} B, over {bound} B"
    );
}
