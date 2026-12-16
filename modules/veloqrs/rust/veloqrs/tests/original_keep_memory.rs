//! What keeping a FIT original costs in live memory, and what is kept past the
//! size the columnar container is tried for.
//!
//! Scenario: a ride file is kept as a chain of the tracked fixture repeated.
//! Expected behaviour: keeping holds a small multiple of the file at its peak,
//! and a file longer than the container's ceiling is stored as deflate and reads
//! back byte for byte.

use rusqlite::Connection;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use veloqrs::PersistentEngine;
use veloqrs::persistence::fit_columns;
use veloqrs::persistence::originals::{MAX_COLUMNS_INPUT_BYTES, keep_original, original_of};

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

fn peak_above_start<R>(f: impl FnOnce() -> R) -> (R, isize) {
    let start = LIVE_BYTES.with(|live| live.get());
    PEAK_BYTES.with(|peak| peak.set(start));
    let out = f();
    (out, PEAK_BYTES.with(|peak| peak.get()) - start)
}

/// The fixture ride repeated until the chain is at least `len` bytes.
fn chain(len: usize) -> Vec<u8> {
    let ride = fit_columns::decode(include_bytes!("fixtures/fit_columns/ride.columns")).unwrap();
    let mut out = Vec::with_capacity(len + ride.len());
    while out.len() < len {
        out.extend_from_slice(&ride);
    }
    out
}

fn open() -> (tempfile::TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("originals.db");
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open engine"));
    let conn = Connection::open(&path).unwrap();
    (dir, conn)
}

fn codec_of(conn: &Connection, key: &str) -> String {
    conn.query_row(
        "SELECT body_codec FROM ride_originals WHERE activity_id = ?1",
        [key],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_past_the_ceiling_is_kept_as_deflate_and_reads_back() {
    let (_dir, conn) = open();
    let file = chain(MAX_COLUMNS_INPUT_BYTES + 1);
    keep_original(
        &conn,
        "long",
        veloqrs::persistence::SourceKind::Files,
        "fit",
        &file,
        1,
    )
    .unwrap();
    assert_eq!(codec_of(&conn, "long"), "deflate");
    assert_eq!(original_of(&conn, "long").unwrap().unwrap(), file);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_under_the_ceiling_is_kept_as_columns() {
    let (_dir, conn) = open();
    let file = chain(1 << 20);
    keep_original(
        &conn,
        "short",
        veloqrs::persistence::SourceKind::Files,
        "fit",
        &file,
        1,
    )
    .unwrap();
    assert_eq!(codec_of(&conn, "short"), "fit-columns");
    assert_eq!(original_of(&conn, "short").unwrap().unwrap(), file);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn keeping_a_file_peaks_at_a_small_multiple_of_it() {
    let (_dir, conn) = open();
    let file = chain(1 << 20);
    let (_, peak) = peak_above_start(|| {
        keep_original(
            &conn,
            "ride",
            veloqrs::persistence::SourceKind::Files,
            "fit",
            &file,
            1,
        )
        .unwrap();
    });
    assert!(
        peak < 6 * file.len() as isize,
        "peak {peak} bytes for a file of {}",
        file.len()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn keeping_a_file_at_the_ceiling_stays_under_64_mib() {
    let (_dir, conn) = open();
    let file = chain(MAX_COLUMNS_INPUT_BYTES);
    let (_, peak) = peak_above_start(|| {
        keep_original(
            &conn,
            "ride",
            veloqrs::persistence::SourceKind::Files,
            "fit",
            &file,
            1,
        )
        .unwrap();
    });
    assert!(peak < 64 << 20, "peak {peak} bytes");
}
