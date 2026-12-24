//! What keeping, reading and exporting an original file costs under each body
//! codec, measured on real FIT files named on the command line.
//!
//! Each file is kept twice through `keep_original`: once as `fit`, which tries
//! the columnar container, and once under a format the codec dispatch stores as
//! plain deflate, which is the cost before the container existed. Every read is
//! then timed against both rows, so each figure has its own baseline.
//!
//! Times on a shared machine are noisy; the minimum of the samples is the figure
//! to read, and the ratios hold better than the absolute times. Peak heap is
//! counted by the allocator and does not depend on load.
//!
//! Run: `cargo bench -p veloqrs --bench original_codec_cost -- <file.fit>...`

use std::alloc::{GlobalAlloc, Layout, System};
use std::hint::black_box;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use rusqlite::Connection;
use veloq_import::fit_raw::RawFit;
use veloqrs::PersistentEngine;
use veloqrs::persistence::fit_columns;
use veloqrs::persistence::originals::{
    keep_fuller, keep_original, original_of, original_unreadable, replaces, stored_original_of,
};

struct Counting;

static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

#[allow(
    unsafe_code,
    reason = "the counting allocator is an unsafe impl of GlobalAlloc"
)]
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let live = LIVE.fetch_add(layout.size(), Ordering::Relaxed) + layout.size();
        PEAK.fetch_max(live, Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOC: Counting = Counting;

/// Timed runs per figure, `SAMPLES` in the environment or nine.
fn samples() -> usize {
    std::env::var("SAMPLES")
        .ok()
        .and_then(|n| n.parse().ok())
        .filter(|n| *n > 0)
        .unwrap_or(9)
}

/// Minimum and median milliseconds of the timed runs, and the heap the run
/// reached above what was live when it began.
fn time<T>(mut run: impl FnMut() -> T) -> (f64, f64, usize) {
    let samples = samples();
    let mut times = Vec::with_capacity(samples);
    let mut peak = 0;
    for _ in 0..samples {
        let base = LIVE.load(Ordering::Relaxed);
        PEAK.store(base, Ordering::Relaxed);
        let started = Instant::now();
        black_box(run());
        times.push(started.elapsed().as_secs_f64() * 1e3);
        peak = peak.max(PEAK.load(Ordering::Relaxed).saturating_sub(base));
    }
    times.sort_by(f64::total_cmp);
    (times[0], times[samples / 2], peak)
}

fn deflate9(bytes: &[u8]) -> Vec<u8> {
    deflate_at(bytes, 9)
}

fn deflate_at(bytes: &[u8], level: u32) -> Vec<u8> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::new(level));
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

fn inflate(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    DeflateDecoder::new(body).read_to_end(&mut out).unwrap();
    out
}

fn row(name: &str, (min, median, peak): (f64, f64, usize), raw: usize) {
    println!(
        "  {name:<34} {min:>9.2} ms min {median:>9.2} ms median   peak heap {:>8.2} MiB ({:.2}x file)",
        peak as f64 / 1_048_576.0,
        peak as f64 / raw as f64
    );
}

fn pair(name: &str, columns: (f64, f64, usize), plain: (f64, f64, usize), raw: usize) {
    row(&format!("{name}, columns"), columns, raw);
    row(&format!("{name}, deflate"), plain, raw);
    println!("  {name:<34} ratio {:.2}x", columns.0 / plain.0);
}

fn main() {
    let files: Vec<String> = std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with("--"))
        .collect();
    if files.is_empty() {
        eprintln!("name one or more FIT files");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("originals.db");
    drop(PersistentEngine::new(path.to_str().unwrap()).expect("open engine"));
    let conn = Connection::open(&path).unwrap();

    for (n, file) in files.iter().enumerate() {
        let bytes = std::fs::read(file).unwrap();
        let raw = bytes.len();
        let deflated = deflate9(&bytes);
        let packed = fit_columns::encode(&RawFit::tokenise(&bytes));
        let exact = fit_columns::decode(&packed).is_ok_and(|back| back == bytes);
        println!(
            "file {n}: {raw} bytes, deflate-9 {} ({:.3}), columns {} ({:.3}), rebuilds exactly: {exact}",
            deflated.len(),
            deflated.len() as f64 / raw as f64,
            packed.len(),
            packed.len() as f64 / raw as f64,
        );

        println!(" primitives");
        row("deflate-9 of the file", time(|| deflate9(&bytes)), raw);
        for level in [1, 6] {
            row(
                &format!("deflate-{level}, {} bytes", deflate_at(&bytes, level).len()),
                time(|| deflate_at(&bytes, level)),
                raw,
            );
        }
        row(
            "inflate of the deflate body",
            time(|| inflate(&deflated)),
            raw,
        );
        row(
            "tokenise",
            time(|| RawFit::tokenise(&bytes).segments.len()),
            raw,
        );
        row(
            "tokenise and encode container",
            time(|| fit_columns::encode(&RawFit::tokenise(&bytes))),
            raw,
        );
        row(
            "decode container",
            time(|| fit_columns::decode(&packed)),
            raw,
        );
        row(
            "sha256 of the file",
            time(|| veloq_link::digest::sha256(&[bytes.as_slice()])),
            raw,
        );
        row("crc32 of the file", time(|| crc32fast::hash(&bytes)), raw);
        row(
            "field census (decoder pass)",
            time(|| {
                veloqrs::fit::message_fields(&bytes)
                    .map(|fields| fields.len())
                    .ok()
            }),
            raw,
        );

        let columns_key = format!("columns-{n}");
        let plain_key = format!("plain-{n}");
        println!(" through the store");
        pair(
            "keep_original",
            time(|| {
                keep_original(
                    &conn,
                    &columns_key,
                    veloqrs::persistence::SourceKind::Files,
                    "fit",
                    &bytes,
                    1,
                )
                .unwrap()
            }),
            time(|| {
                keep_original(
                    &conn,
                    &plain_key,
                    veloqrs::persistence::SourceKind::Files,
                    "plain",
                    &bytes,
                    1,
                )
                .unwrap()
            }),
            raw,
        );
        let codec = |key: &str| -> (String, i64) {
            conn.query_row(
                "SELECT body_codec, length(body) FROM ride_originals WHERE activity_id = ?1",
                [key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        println!(
            "  stored as {:?} and {:?}",
            codec(&columns_key),
            codec(&plain_key)
        );
        pair(
            "original_of",
            time(|| original_of(&conn, &columns_key).unwrap().map(|b| b.len())),
            time(|| original_of(&conn, &plain_key).unwrap().map(|b| b.len())),
            raw,
        );
        pair(
            "stored_original_of",
            time(|| {
                stored_original_of(&conn, &columns_key)
                    .unwrap()
                    .map(|s| s.raw_len)
            }),
            time(|| {
                stored_original_of(&conn, &plain_key)
                    .unwrap()
                    .map(|s| s.raw_len)
            }),
            raw,
        );
        pair(
            "original_unreadable (detail read)",
            time(|| original_unreadable(&conn, &columns_key)),
            time(|| original_unreadable(&conn, &plain_key)),
            raw,
        );
        // A second file of the ride that differs in its last byte: the offer
        // inflates the kept one and walks both with the decoder before it keeps.
        let mut other = bytes.clone();
        if let Some(last) = other.last_mut() {
            *last ^= 0xFF;
        }
        // The comparison alone, over two files that differ: it must come under
        // two milliseconds on a one-hour file.
        row(
            "replaces, two differing files",
            time(|| replaces(&bytes, &other)),
            raw,
        );
        row(
            "keep_fuller, a differing file",
            time(|| {
                conn.execute(
                    "DELETE FROM ride_original_extras WHERE activity_id = ?1",
                    [&columns_key],
                )
                .unwrap();
                keep_original(
                    &conn,
                    &columns_key,
                    veloqrs::persistence::SourceKind::Files,
                    "fit",
                    &bytes,
                    1,
                )
                .unwrap();
                keep_fuller(
                    &conn,
                    &columns_key,
                    veloqrs::persistence::SourceKind::Files,
                    "fit",
                    &other,
                    2,
                )
                .unwrap();
            }),
            raw,
        );
        println!();
    }
}
