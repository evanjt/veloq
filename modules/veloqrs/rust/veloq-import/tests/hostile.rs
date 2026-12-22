//! Damaged and hostile bytes through every decoder of the import crate.
//!
//! Scenario: a file is cut short, has bytes flipped, a length field raised to
//! its largest value, or is built to make a reader trust a number it carries.
//! Expected behaviour: each decoder returns, never panics, and holds memory
//! near the input's size.
//!
//! Damage that a checksum or an authentication tag would refuse is reached by
//! the builders, which write the damaged field and then the checksum over it.

use std::alloc::{GlobalAlloc, Layout, System};
use std::io::Write;
use std::ops::ControlFlow;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use veloq_import::testkit::{gpx_ride, gzip, tcx_ride, wide_fit, zip_of};
use veloq_import::wellness::Wellness;
use veloq_import::{fit, read_text_ride, walk};

struct Counting;

static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let now = LIVE.fetch_add(layout.size(), Ordering::Relaxed) + layout.size();
        PEAK.fetch_max(now, Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// The peak is one counter for the whole binary, so a case runs alone.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// Memory a decoder may hold beyond a multiple of its input.
const MEMORY_FLOOR: usize = 8 << 20;
const MEMORY_PER_INPUT_BYTE: usize = 32;
const TIME_BOUND: Duration = Duration::from_secs(5);
const CASES_PER_SEED: usize = 120;

struct Decoder {
    name: &'static str,
    seeds: fn() -> Vec<Vec<u8>>,
    run: fn(&[u8]),
}

/// The decoders of this crate, each as bytes in and nothing out. A reader
/// added to the crate is added here.
fn decoders() -> Vec<Decoder> {
    vec![
        Decoder {
            name: "walk",
            seeds: walk_seeds,
            run: walk_bytes,
        },
        Decoder {
            name: "fit parse",
            seeds: fit_seeds,
            run: |b| {
                let _ = fit::parse_fit_activity(b);
            },
        },
        Decoder {
            name: "fit decode",
            seeds: fit_seeds,
            run: |b| {
                let _ = fit::decode(b);
            },
        },
        Decoder {
            name: "fit peek",
            seeds: fit_seeds,
            run: |b| {
                let _ = fit::peek(b);
                let _ = fit::file_type(b);
            },
        },
        Decoder {
            name: "gpx and tcx",
            seeds: text_seeds,
            run: |b| {
                let _ = read_text_ride(b);
            },
        },
        Decoder {
            name: "wellness",
            seeds: wellness_seeds,
            run: |b| {
                let mut days = Wellness::default();
                let _ = days.add_file(b);
                let _ = days.into_days();
            },
        },
    ]
}

fn fit_seeds() -> Vec<Vec<u8>> {
    vec![wide_fit(20, 6, 40), wide_fit(60_000, 255, 20)]
}

fn text_seeds() -> Vec<Vec<u8>> {
    vec![
        gpx_ride(1_700_000_000, 30, None),
        tcx_ride(1_700_000_000, 30, "Biking"),
    ]
}

fn wellness_seeds() -> Vec<Vec<u8>> {
    vec![
        br#"[{"id":"2024-03-01","restingHR":48,"hrv":71.5,"sleepSecs":27000},
            {"id":"2024-03-02","restingHR":50,"hrv":66.0,"sleepSecs":25000}]"#
            .to_vec(),
    ]
}

fn walk_seeds() -> Vec<Vec<u8>> {
    let ride = gpx_ride(1_700_000_000, 20, None);
    vec![
        zip_of(&[
            ("rides/a.gpx".into(), ride.clone()),
            ("b.fit".into(), wide_fit(20, 6, 20)),
        ]),
        gzip(&ride),
        tar_of(&[("a.gpx", &ride)]),
    ]
}

/// The walk of a folder holding `bytes` under a name each archive form reads.
fn walk_bytes(bytes: &[u8]) {
    for name in ["a.zip", "a.gpx.gz", "a.tar", "a.fit", "a.tar.gz", "a.7z"] {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join(name), bytes).unwrap();
        walk_folder(folder.path());
    }
}

fn walk_folder(root: &Path) {
    let _ = walk::walk(root, 0, &mut |_, _| ControlFlow::Continue(()));
}

/// A ustar archive of regular files.
fn tar_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    for (name, bytes) in files {
        out.extend_from_slice(&tar_header(
            name,
            format!("{:011o}\0", bytes.len()).as_bytes(),
        ));
        out.extend_from_slice(bytes);
        out.resize(out.len().next_multiple_of(512), 0);
    }
    out.extend_from_slice(&[0u8; 1024]);
    out
}

/// A header block for a regular file with `size` as its 12-byte size field.
fn tar_header(name: &str, size: &[u8]) -> [u8; 512] {
    let mut header = [0u8; 512];
    header[..name.len()].copy_from_slice(name.as_bytes());
    header[100..108].copy_from_slice(b"0000644\0");
    header[124..124 + size.len()].copy_from_slice(size);
    header[156] = b'0';
    header[257..263].copy_from_slice(b"ustar\0");
    header[148..156].copy_from_slice(b"        ");
    let sum: u32 = header.iter().map(|b| u32::from(*b)).sum();
    header[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
    header
}

/// A small seeded generator, so a failing case names the same bytes every run.
struct Seeded(u64);

impl Seeded {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, bound: usize) -> usize {
        (self.next() % bound.max(1) as u64) as usize
    }
}

/// Truncations, byte flips and length fields raised to their largest value.
fn damaged(seed: &[u8], which: usize) -> Vec<u8> {
    let mut rng = Seeded(0x9E37_79B9_7F4A_7C15 ^ ((which as u64 + 1) * 0x1000_0000_01B3));
    let mut bytes = seed.to_vec();
    match which % 3 {
        0 => bytes.truncate(rng.below(seed.len())),
        1 => {
            for _ in 0..1 + rng.below(8) {
                let at = rng.below(bytes.len());
                bytes[at] ^= 1 << rng.below(8);
            }
        }
        _ => {
            let width = [1usize, 2, 4, 8][rng.below(4)];
            if bytes.len() > width {
                let at = rng.below(bytes.len() - width);
                bytes[at..at + width].fill(0xFF);
            }
        }
    }
    bytes
}

/// Run `decoder` on `bytes` alone and hold it to the three bounds.
fn hold(decoder: &str, case: &str, bytes: &[u8], run: fn(&[u8])) {
    let _alone = ONE_AT_A_TIME.lock().unwrap_or_else(|p| p.into_inner());
    let start_live = LIVE.load(Ordering::Relaxed);
    PEAK.store(start_live, Ordering::Relaxed);
    let started = Instant::now();
    let outcome = catch_unwind(AssertUnwindSafe(|| run(bytes)));
    let took = started.elapsed();
    let peak = PEAK.load(Ordering::Relaxed).saturating_sub(start_live);
    assert!(
        outcome.is_ok(),
        "{decoder} {case}: panicked on {} bytes",
        bytes.len()
    );
    assert!(
        peak <= MEMORY_FLOOR + MEMORY_PER_INPUT_BYTE * bytes.len(),
        "{decoder} {case}: {peak} bytes live for {} input bytes",
        bytes.len()
    );
    assert!(took < TIME_BOUND, "{decoder} {case}: took {took:?}");
}

/// Scenario: every decoder is run over truncated, flipped and length-inflated
/// copies of each of its seeds.
/// Expected behaviour: no panic, memory near the input, a bounded time.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn every_decoder_survives_damage_to_its_seeds() {
    for decoder in decoders() {
        for (seed_number, seed) in (decoder.seeds)().iter().enumerate() {
            hold(
                decoder.name,
                &format!("seed {seed_number}"),
                seed,
                decoder.run,
            );
            for which in 0..CASES_PER_SEED {
                let bytes = damaged(seed, which);
                hold(
                    decoder.name,
                    &format!("seed {seed_number} case {which}"),
                    &bytes,
                    decoder.run,
                );
            }
        }
    }
}

/// Scenario: a tar header whose size field is base-256 and decodes to the
/// largest 64-bit number, as a plain entry and as an extended-name entry.
/// Expected behaviour: the walk reads the archive as damaged and returns.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn a_tar_entry_of_the_largest_size_is_refused_not_panicked_on() {
    let mut size = [0u8; 12];
    size[0] = 0x80;
    size[4..].fill(0xFF);
    for kind in *b"0Lx5" {
        let mut header = tar_header("big.gpx", &size);
        header[156] = kind;
        let mut archive = header.to_vec();
        archive.extend_from_slice(&[0u8; 1024]);
        hold(
            "walk",
            &format!("tar kind {}", kind as char),
            &archive,
            walk_bytes,
        );
    }
}

/// Scenario: 255 one-byte fields, a long run of messages.
/// Expected behaviour: memory stays near the file's size.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn a_fit_definition_of_every_field_is_read_near_its_size() {
    let file = wide_fit(20, 255, 4_000);
    hold("fit parse", "255 fields", &file, |b| {
        let _ = fit::parse_fit_activity(b);
    });
}

/// Scenario: markup and JSON nested far deeper than any file a device writes.
/// Expected behaviour: the readers return.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn deeply_nested_documents_are_read_without_overflowing_the_stack() {
    let depth = 50_000;
    let mut xml = b"<gpx>".to_vec();
    for _ in 0..depth {
        xml.extend_from_slice(b"<a>");
    }
    hold("gpx and tcx", "deep xml", &xml, |b| {
        let _ = read_text_ride(b);
    });
    let mut json = br#"{"id":"2024-03-01","x":"#.to_vec();
    json.extend(std::iter::repeat_n(b'[', depth));
    hold("wellness", "deep json", &json, |b| {
        let mut days = Wellness::default();
        let _ = days.add_file(b);
    });
}

/// Scenario: GPX points timed in the years 0001 and 9999, and a time past
/// the range of a date.
/// Expected behaviour: the reader returns a result or a fault, never panics.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn track_times_at_the_edges_of_the_calendar_are_read() {
    for time in [
        "0001-01-01T00:00:00Z",
        "9999-12-31T23:59:59Z",
        "99999-01-01T00:00:00Z",
    ] {
        let mut gpx = Vec::new();
        write!(
            gpx,
            "<gpx><trk><trkseg><trkpt lat=\"1\" lon=\"1\"><time>{time}</time></trkpt>\
             <trkpt lat=\"1.001\" lon=\"1\"><time>{time}</time></trkpt></trkseg></trk></gpx>"
        )
        .unwrap();
        hold("gpx and tcx", time, &gpx, |b| {
            let _ = read_text_ride(b);
        });
    }
}
