//! What ranking the section catalogue costs in live memory.
//!
//! Scenario: a library whose sections lie on separate ground, each crossed by
//! three rides of 5,000 fixes that cross no other section, ranked once with 60
//! rides and once with 180.
//! Expected behaviour: ranking holds the tracks of the rides it is measuring a
//! section from, not every ride that crosses any section, so tripling the
//! library leaves the peak within a fifth of where it was. Reading every
//! member track before measuring any section triples it and fails this.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::path::PathBuf;

use rusqlite::{Connection, params};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

const RIDES_PER_SECTION: usize = 3;
const FIXES: u32 = 5_000;
const LINE_FIXES: u32 = 40;

// Live and peak bytes are counted per thread, so the measurement is
// deterministic while the harness runs other tests. Ranking on the caller's
// lock reads and measures on the calling thread. Const-initialised and
// Drop-free, so the counter never allocates.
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

/// A northward run of `fixes` fixes starting at `origin`, a hundredth of a
/// degree of longitude to the east for each `lane`.
fn run(origin: (f64, f64), lane: usize, fixes: u32) -> Vec<GpsPoint> {
    (0..fixes)
        .map(|i| GpsPoint {
            latitude: origin.0 + f64::from(i) * 0.00002,
            longitude: origin.1 + lane as f64 * 0.000_01,
            elevation: Some(400.0 + f64::from(i % 50)),
        })
        .collect()
}

/// Ground of its own for section `n`: half a degree from every other.
fn ground(n: usize) -> (f64, f64) {
    (40.0 + (n % 20) as f64 * 0.5, 5.0 + (n / 20) as f64 * 0.5)
}

/// Creates the schema, then writes the rides, their tracks, one section per
/// three rides and every pass by hand, so the library is built without the
/// detector.
fn seed(dir: &TempDir, sections: usize) -> PathBuf {
    let path = dir.path().join("rank_memory.db");
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("engine"));

    let mut db = Connection::open(&path).expect("raw open");
    let tx = db.transaction().expect("transaction");
    {
        let mut activity = tx
            .prepare(
                "INSERT INTO activities
                     (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                      start_date, name, distance_meters, duration_secs)
                 VALUES (?1, 'Ride', ?2, ?3, ?4, ?5, ?6, ?1, 11000.0, 1800)",
            )
            .expect("prepare activity");
        let mut track = tx
            .prepare(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?, ?, ?)",
            )
            .expect("prepare track");
        let mut section = tx
            .prepare(
                "INSERT INTO sections
                     (id, section_type, name, sport_type, polyline_blob, distance_meters,
                      representative_activity_id, created_at, visit_count,
                      bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES (?1, 'auto', ?1, 'Ride', ?2, 90.0, ?3,
                         '2026-01-01T00:00:00Z', 3, ?4, ?5, ?6, ?6)",
            )
            .expect("prepare section");
        let mut pass = tx
            .prepare(
                "INSERT INTO section_activities
                     (section_id, activity_id, direction, start_index, end_index, distance_meters)
                 VALUES (?, ?, 'same', 2000, ?, 90.0)",
            )
            .expect("prepare pass");
        for n in 0..sections {
            let origin = ground(n);
            let section_id = format!("s{n}");
            let start = (origin.0 + 2000.0 * 0.00002, origin.1);
            let line = veloqrs::persistence::codec::serialize_points(&run(start, 0, LINE_FIXES))
                .expect("line");
            section
                .execute(params![
                    &section_id,
                    line,
                    format!("r{n}x0"),
                    start.0,
                    start.0 + f64::from(LINE_FIXES) * 0.00002,
                    origin.1,
                ])
                .expect("section");
            for lane in 0..RIDES_PER_SECTION {
                let id = format!("r{n}x{lane}");
                let points = run(origin, lane, FIXES);
                let blob = veloqrs::persistence::codec::serialize_points(&points).expect("track");
                activity
                    .execute(params![
                        &id,
                        origin.0,
                        origin.0 + 0.1,
                        origin.1,
                        origin.1 + 0.001,
                        1_767_225_600 + i64::try_from(n * 7 + lane).expect("start"),
                    ])
                    .expect("activity");
                track.execute(params![&id, &blob, FIXES]).expect("track");
                pass.execute(params![&section_id, &id, 2000 + LINE_FIXES - 1])
                    .expect("pass");
            }
        }
    }
    tx.commit().expect("commit");
    path
}

/// The peak live bytes of one ranking of a library holding `rides` rides.
fn ranking_peak(rides: usize) -> isize {
    let dir = TempDir::new().unwrap();
    let path = seed(&dir, rides / RIDES_PER_SECTION);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine.load().expect("load");

    let (ranked, peak) = peak_above_start(|| engine.rank_catalogue_for_test());
    ranked.expect("rank");

    let db = Connection::open(&path).expect("raw open");
    let scored: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE rank_score IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .expect("count scored");
    assert_eq!(scored, i64::try_from(rides / RIDES_PER_SECTION).unwrap());
    peak
}

#[test]
fn ranking_three_times_the_rides_on_separate_ground_peaks_within_a_fifth() {
    let small = ranking_peak(60);
    let large = ranking_peak(180);
    assert!(
        large * 5 <= small * 6,
        "ranking 180 rides peaked at {large} B, against {small} B for 60"
    );
}
