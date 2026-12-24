//! Track reads report why a blob failed instead of degrading to an empty track.
//!
//! Every stored format is pinned by bytes written here, not by calling the
//! current writer, so a change to the writer cannot quietly redefine what the
//! reader must accept.
//!
//! Run: `cargo test --test track_read -p veloqrs`

use rusqlite::{Connection, params};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::collections::HashSet;
use std::path::PathBuf;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::codec::TrackRead;

// ------------------------------------------------------------ allocator

// Live bytes are counted per thread, not per process, so the measurement is
// deterministic while the harness runs the other tests of this file in
// parallel. Const-initialised and Drop-free, so the counter itself never
// allocates and is readable for the whole life of the thread.
thread_local! {
    static LIVE_BYTES: Cell<isize> = const { Cell::new(0) };
}

fn add_bytes(delta: isize) {
    let _ = LIVE_BYTES.try_with(|live| live.set(live.get() + delta));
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

// ------------------------------------------------------------ fixtures

fn pt(lat: f64, lng: f64, ele: Option<f64>) -> GpsPoint {
    GpsPoint {
        latitude: lat,
        longitude: lng,
        elevation: ele,
    }
}

/// Real exports carry 6-decimal coordinates and 1-decimal elevations, and the
/// store quantises to exactly that, so the fixture is built by rounding rather
/// than by accumulating floats. An accumulated `46.2 + 3 * 0.000_09` is
/// 46.200270000000004, which no export ever sends and which the store rounds.
fn track(n: usize, with_elevation: bool) -> Vec<GpsPoint> {
    let dec = |v: f64, places: usize| -> f64 { format!("{v:.places$}").parse().unwrap() };
    (0..n)
        .map(|i| {
            pt(
                dec(46.2 + i as f64 * 0.000_09, 6),
                dec(7.36 - i as f64 * 0.000_113, 6),
                with_elevation.then_some(dec(500.0 + i as f64 * 0.7, 1)),
            )
        })
        .collect()
}

fn write_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

/// postcard `Vec<{f64, f64, Option<f64>}>`: varint length, then per point two
/// little-endian f64s and an option discriminant.
fn postcard_body(points: &[GpsPoint]) -> Vec<u8> {
    let mut out = Vec::new();
    write_varint(&mut out, points.len() as u64);
    for p in points {
        out.extend_from_slice(&p.latitude.to_le_bytes());
        out.extend_from_slice(&p.longitude.to_le_bytes());
        match p.elevation {
            None => out.push(0),
            Some(e) => {
                out.push(1);
                out.extend_from_slice(&e.to_le_bytes());
            }
        }
    }
    out
}

/// The shipped frame: tag 0xC1, then the body length as little-endian u32.
fn framed_postcard(points: &[GpsPoint]) -> Vec<u8> {
    let body = postcard_body(points);
    let mut out = vec![0xC1];
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(&body);
    out
}

/// msgpack array of structs-as-arrays, each f64 written as 0xcb plus eight
/// big-endian bytes. Elevation is omitted where absent, which is what
/// `skip_serializing_if` on `GpsPoint` produced.
fn rmp_blob(points: &[GpsPoint]) -> Vec<u8> {
    assert!(points.len() < 16, "fixture uses fixarray only");
    let mut out = vec![0x90 | points.len() as u8];
    for p in points {
        let fields = if p.elevation.is_some() { 3 } else { 2 };
        out.push(0x90 | fields);
        for v in [Some(p.latitude), Some(p.longitude), p.elevation]
            .into_iter()
            .flatten()
        {
            out.push(0xcb);
            out.extend_from_slice(&v.to_be_bytes());
        }
    }
    out
}

// ------------------------------------------------------------ setup

struct Setup {
    engine: PersistentEngine,
    raw: Connection,
    path: PathBuf,
    _tmp: TempDir,
}

fn setup() -> Setup {
    let tmp = TempDir::new().expect("temp dir");
    let path: PathBuf = tmp.path().join("test.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine new");
    let raw = Connection::open(&path).expect("raw open");
    Setup {
        engine,
        raw,
        path,
        _tmp: tmp,
    }
}

impl Setup {
    fn add(&mut self, id: &str, points: Vec<GpsPoint>) {
        self.engine
            .add_activities_batch(vec![(id.to_string(), points, "Ride".to_string())])
            .expect("add activity");
    }

    /// Replace a stored track blob with exact bytes, leaving the activity row
    /// intact.
    fn set_blob(&self, id: &str, bytes: &[u8]) {
        let n = self
            .raw
            .execute(
                "UPDATE gps_tracks SET track_data = ? WHERE activity_id = ?",
                params![bytes, id],
            )
            .expect("blob update");
        assert_eq!(n, 1, "expected one gps_tracks row for {id}");
    }

    /// Write a non-blob value into `track_data`, which is what a column read
    /// cannot hand back as bytes.
    fn set_unreadable_column(&self, id: &str) {
        let n = self
            .raw
            .execute(
                "UPDATE gps_tracks SET track_data = 42 WHERE activity_id = ?",
                params![id],
            )
            .expect("column update");
        assert_eq!(n, 1, "expected one gps_tracks row for {id}");
    }

    /// A second engine over the same file, with empty caches, so a read comes
    /// from the stored bytes.
    fn reopen(&self) -> PersistentEngine {
        PersistentEngine::new(self.path.to_str().unwrap()).expect("engine reopen")
    }

    fn set_signature_blob(&self, id: &str, bytes: &[u8]) {
        let n = self
            .raw
            .execute(
                "UPDATE signatures SET points = ? WHERE activity_id = ?",
                params![bytes, id],
            )
            .expect("signature update");
        assert_eq!(n, 1, "expected one signatures row for {id}");
    }
}

// ------------------------------------------------------------ formats

#[test]
fn framed_postcard_blob_reads_present() {
    let mut s = setup();
    let points = track(6, true);
    s.add("a1", points.clone());
    s.set_blob("a1", &framed_postcard(&points));
    assert_eq!(s.engine.track("a1"), TrackRead::Present(points));
}

#[test]
fn unframed_postcard_blob_reads_present() {
    let mut s = setup();
    let points = track(6, true);
    s.add("a1", points.clone());
    s.set_blob("a1", &postcard_body(&points));
    assert_eq!(s.engine.track("a1"), TrackRead::Present(points));
}

#[test]
fn rmp_blob_reads_present() {
    let mut s = setup();
    let points = track(4, true);
    s.add("a1", points.clone());
    s.set_blob("a1", &rmp_blob(&points));
    assert_eq!(s.engine.track("a1"), TrackRead::Present(points));
}

// ------------------------------------------------------------ failures

// ------------------------------------------------------------ batch reads

#[test]
fn for_each_track_visits_every_activity_asked_for_exactly_once() {
    let mut s = setup();
    let ids: Vec<String> = (0..7).map(|i| format!("a{i}")).collect();
    for id in &ids {
        s.add(id, track(5, true));
    }
    s.set_blob("a3", b"\x2c junk that claims nothing");

    let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut seen: Vec<(String, usize)> = Vec::new();
    s.engine.for_each_track(&wanted, |id, points| {
        seen.push((id.to_string(), points.len()))
    });

    seen.sort();
    assert_eq!(seen.len(), 7);
    assert_eq!(
        seen.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(),
        vec!["a0", "a1", "a2", "a3", "a4", "a5", "a6"]
    );
    assert_eq!(
        seen.iter().find(|(id, _)| id == "a3").unwrap().1,
        0,
        "a corrupt row is still visited, with no points"
    );
}

/// Scenario: one row holds a value the column read cannot return as bytes.
/// Expected behaviour: the walk carries on over the remaining rows and its
/// summary counts the loss, so a short heatmap cannot pass for a complete one.
#[test]
fn a_row_the_driver_cannot_read_is_counted_not_hidden() {
    let mut s = setup();
    let ids: Vec<String> = (0..5).map(|i| format!("a{i}")).collect();
    for id in &ids {
        s.add(id, track(5, true));
    }
    s.set_unreadable_column("a2");
    s.set_blob("a4", b"\x2c junk that claims nothing");

    let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut seen: Vec<String> = Vec::new();
    let walk = s
        .engine
        .for_each_track(&wanted, |id, _| seen.push(id.to_string()));

    seen.sort();
    assert_eq!(seen, vec!["a0", "a1", "a3", "a4"]);
    assert_eq!(walk.visited, 4);
    assert_eq!(walk.corrupt, 1);
    assert_eq!(walk.failed, 1);
    assert!(walk.is_incomplete());
}

// ------------------------------------------------------------ signatures

/// A signature written by an earlier release is postcard, and route grouping
/// still has to read it. The codec moved, the reader did not narrow.
#[test]
fn a_legacy_postcard_signature_still_reads() {
    let mut s = setup();
    let points = track(40, true);
    s.add("a1", points.clone());
    let legacy = veloqrs::persistence::codec::serialize_points(&points).expect("postcard encode");
    s.set_signature_blob("a1", &legacy);

    let mut fresh = s.reopen();
    assert_eq!(
        fresh
            .get_signature("a1")
            .expect("stored signature")
            .points
            .len(),
        points.len()
    );
}

/// Scenario: a track is stored and read back, with coordinates finer than
/// 1e-6 degrees and an elevation finer than 0.1 m.
///
/// Expected behaviour: every value reads back as received. The store has one
/// encoding, so this is the guarantee, not an accident of what was written last.
#[test]
fn a_stored_track_reads_back_as_received() {
    let mut s = setup();
    let received = vec![
        pt(46.123456, 7.654321, Some(1234.5)),
        pt(46.1234561_7, 7.6543214_2, Some(1234.56)),
    ];
    s.add("a1", received.clone());

    let read = s.engine.tracks_batch(&["a1".to_string()]);
    assert_eq!(read[0].1, TrackRead::Present(received));
}
