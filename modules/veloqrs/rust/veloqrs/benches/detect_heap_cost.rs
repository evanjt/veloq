//! What a section detect holds live, by phase and by holder.
//!
//! The library is synthetic: `PROBE_N` one-hour activities of 3,600 points at
//! 1 Hz on 25 routes, each a 21.6 km serpentine in its own 5.5 km cell, each
//! pass within 3 m of its route, one a day. They are stored through the
//! process-wide engine and the detect is started the way a finished import
//! starts it, so the run applies on its own worker. A second detect follows
//! `PROBE_EXTRA` more activities, one on every route in turn.
//!
//! The allocator counts live bytes across every thread and files each block of
//! `PROBE_MIN` bytes or more under its call stack. The phase is read from the
//! worker's own log lines. At each phase's peak the live bytes by stack are
//! kept, and the report merges them by their nearest engine frames. Nothing
//! asserts, it prints a table.
//!
//! `PROBE_EXTRA_TIMED=0` stores the extras with no time stream, which is the
//! only way the second detect meets a warm cache.
//! `PROBE_THREADS` sizes the pool as a device with that many workers would,
//! since each worker cutting a candidate holds its own working set.
//! `PROBE_STACKS=0` leaves the stacks out, which is the run to read the
//! resident set from: the stack table is itself resident.
//!
//!     PROBE_N=2000 CARGO_PROFILE_RELEASE_DEV_DEBUG=line-tables-only \
//!         cargo bench -p veloqrs --features synthetic --profile release-dev --bench detect_heap_cost

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use tracematch::GpsPoint;
use veloqrs::persistence::persistent_engine_ffi::{
    SECTION_DETECTION_HANDLE, persistent_engine_init,
};
use veloqrs::persistence::sections::conditioning;
use veloqrs::persistence::with_persistent_engine;

const PHASES: [&str; 7] = [
    "before", "groups", "load", "seconds", "fold", "apply", "after",
];
const MAX_FRAMES: usize = 40;
const SNAPSHOT_STEP: usize = 4 << 20;

static LIVE: AtomicUsize = AtomicUsize::new(0);
static PHASE: AtomicUsize = AtomicUsize::new(0);
static PHASE_PEAK: [AtomicUsize; 7] = [const { AtomicUsize::new(0) }; 7];
static TRACKING: AtomicBool = AtomicBool::new(false);
static MIN_TRACKED: AtomicUsize = AtomicUsize::new(256);
static TABLE: Mutex<Option<Table>> = Mutex::new(None);

thread_local! {
    static INSIDE: Cell<bool> = const { Cell::new(false) };
}

#[derive(Default)]
struct Table {
    blocks: HashMap<usize, (usize, u64)>,
    by_stack: HashMap<u64, usize>,
    stacks: HashMap<u64, Vec<usize>>,
    tracked: usize,
    snapshots: [Option<Snapshot>; 7],
}

#[derive(Clone)]
struct Snapshot {
    live: usize,
    tracked: usize,
    by_stack: HashMap<u64, usize>,
}

fn grow(bytes: usize) -> usize {
    let live = LIVE.fetch_add(bytes, Ordering::Relaxed) + bytes;
    PHASE_PEAK[PHASE.load(Ordering::Relaxed)].fetch_max(live, Ordering::Relaxed);
    live
}

#[allow(
    unsafe_code,
    reason = "the unsynchronised trace is sound under the table's mutex, and the locking one allocates"
)]
fn capture() -> (u64, Vec<usize>) {
    let mut frames = Vec::with_capacity(MAX_FRAMES);
    // SAFETY: the table's mutex is held by this thread, so no other trace runs.
    unsafe {
        backtrace::trace_unsynchronized(|frame| {
            frames.push(frame.ip() as usize);
            frames.len() < MAX_FRAMES
        });
    }
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for ip in &frames {
        hash = (hash ^ *ip as u64).wrapping_mul(0x0100_0000_01b3);
    }
    (hash, frames)
}

fn with_table(run: impl FnOnce(&mut Table)) {
    let entered = INSIDE
        .try_with(|inside| !inside.replace(true))
        .unwrap_or(false);
    if !entered {
        return;
    }
    if let Ok(mut guard) = TABLE.lock()
        && let Some(table) = guard.as_mut()
    {
        run(table);
    }
    let _ = INSIDE.try_with(|inside| inside.set(false));
}

fn file(ptr: *mut u8, bytes: usize, live: usize) {
    if !TRACKING.load(Ordering::Relaxed) || bytes < MIN_TRACKED.load(Ordering::Relaxed) {
        return;
    }
    with_table(|table| {
        let (hash, frames) = capture();
        table.stacks.entry(hash).or_insert(frames);
        *table.by_stack.entry(hash).or_default() += bytes;
        table.blocks.insert(ptr as usize, (bytes, hash));
        table.tracked += bytes;
        let phase = PHASE.load(Ordering::Relaxed);
        let last = table.snapshots[phase].as_ref().map_or(0, |s| s.live);
        if live > last + SNAPSHOT_STEP.min(last / 64 + 1) {
            table.snapshots[phase] = Some(Snapshot {
                live,
                tracked: table.tracked,
                by_stack: table.by_stack.clone(),
            });
        }
    });
}

fn unfile(ptr: *mut u8, bytes: usize) {
    if !TRACKING.load(Ordering::Relaxed) || bytes < MIN_TRACKED.load(Ordering::Relaxed) {
        return;
    }
    with_table(|table| {
        if let Some((bytes, hash)) = table.blocks.remove(&(ptr as usize)) {
            table.tracked -= bytes;
            if let Some(held) = table.by_stack.get_mut(&hash) {
                *held -= bytes;
            }
        }
    });
}

/// Whether this thread is inside the probe, whose own blocks are not the engine's.
fn own() -> bool {
    INSIDE.try_with(Cell::get).unwrap_or(true)
}

struct Counting;

#[allow(
    unsafe_code,
    reason = "the counting allocator is an unsafe impl of GlobalAlloc"
)]
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let ptr = unsafe { System.alloc(layout) };
        if !own() {
            file(ptr, layout.size(), grow(layout.size()));
        }
        ptr
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let ptr = unsafe { System.alloc_zeroed(layout) };
        if !own() {
            file(ptr, layout.size(), grow(layout.size()));
        }
        ptr
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if !own() {
            LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
            unfile(ptr, layout.size());
        }
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if own() {
            return unsafe { System.realloc(ptr, layout, new_size) };
        }
        unfile(ptr, layout.size());
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
        let moved = unsafe { System.realloc(ptr, layout, new_size) };
        file(moved, new_size, grow(new_size));
        moved
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

// ------------------------------------------------------------ phases

static STARTED: Mutex<Option<Instant>> = Mutex::new(None);
static ECHO: AtomicBool = AtomicBool::new(false);

fn enter(phase: usize) {
    PHASE.store(phase, Ordering::Relaxed);
}

struct PhaseLog;

impl log::Log for PhaseLog {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }
    fn log(&self, record: &log::Record) {
        let entered = INSIDE
            .try_with(|inside| !inside.replace(true))
            .unwrap_or(false);
        let line = record.args().to_string();
        let marks: [(&str, usize); 6] = [
            ("Background thread started", 1),
            ("groups ready", 2),
            ("Total GPS points", 3),
            ("Unified cached incremental:", 4),
            ("Unified cached incremental complete", 5),
            ("No tracks loaded", 5),
        ];
        for (needle, phase) in marks {
            if line.contains(needle) {
                enter(phase);
            }
        }
        if ECHO.load(Ordering::Relaxed) && record.level() <= log::Level::Info {
            let at = STARTED
                .lock()
                .ok()
                .and_then(|s| s.map(|s| s.elapsed().as_secs_f64()))
                .unwrap_or(0.0);
            eprintln!(
                "  [{at:8.2}s {:7.1} MB] {}",
                mb(LIVE.load(Ordering::Relaxed)),
                line.chars().take(180).collect::<String>()
            );
        }
        if entered {
            let _ = INSIDE.try_with(|inside| inside.set(false));
        }
    }
    fn flush(&self) {}
}

static LOGGER: PhaseLog = PhaseLog;

// ------------------------------------------------------------ library

const POINTS: usize = 3_600;
const ROUTES: usize = 25;
const STEP_M: f64 = 6.0;
const LEG_M: f64 = 4_000.0;
const TURN_M: f64 = 400.0;
const CELL_M: f64 = 5_500.0;
const M_PER_DEG_LAT: f64 = 111_320.0;

struct Rng(u64);

impl Rng {
    fn unit(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 11) as f64 / (1u64 << 53) as f64) * 2.0 - 1.0
    }
}

/// East and north metres of the point `along` metres down a serpentine of
/// five legs joined by four turns, 21.6 km in all.
fn serpentine(along: f64) -> (f64, f64) {
    let lap = LEG_M + TURN_M;
    let leg = (along / lap).floor().min(4.0);
    let within = along - leg * lap;
    let outbound = leg as usize % 2 == 0;
    let north = leg * TURN_M;
    if within <= LEG_M {
        let east = if outbound { within } else { LEG_M - within };
        (east, north)
    } else {
        let east = if outbound { LEG_M } else { 0.0 };
        (east, north + (within - LEG_M))
    }
}

fn pass(route: usize, seed: u64) -> Vec<GpsPoint> {
    let mut rng = Rng(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1);
    let (row, col) = ((route / 5) as f64, (route % 5) as f64);
    let lat0 = 46.0 + row * CELL_M / M_PER_DEG_LAT;
    let m_per_deg_lng = M_PER_DEG_LAT * lat0.to_radians().cos();
    let lng0 = 7.0 + col * CELL_M / m_per_deg_lng;
    let (drift_e, drift_n) = (rng.unit() * 2.0, rng.unit() * 2.0);
    (0..POINTS)
        .map(|i| {
            let (east, north) = serpentine(i as f64 * STEP_M);
            let east = east + drift_e + rng.unit() * 0.7;
            let north = north + drift_n + rng.unit() * 0.7;
            GpsPoint::new(lat0 + north / M_PER_DEG_LAT, lng0 + east / m_per_deg_lng)
        })
        .collect()
}

fn store(first: usize, count: usize, timed: bool) {
    let times: Vec<u32> = (0..POINTS as u32).collect();
    for chunk in (first..first + count).collect::<Vec<_>>().chunks(50) {
        with_persistent_engine(|engine| {
            let ids: Vec<String> = chunk.iter().map(|n| format!("a{n:05}")).collect();
            let batch = chunk
                .iter()
                .zip(&ids)
                .map(|(n, id)| (id.clone(), pass(n % ROUTES, *n as u64), "Ride".to_string()))
                .collect();
            engine
                .add_activities_batch(batch)
                .expect("store the tracks");
            let mut all = Vec::with_capacity(ids.len() * POINTS);
            let mut offsets = Vec::with_capacity(ids.len());
            for (n, id) in chunk.iter().zip(&ids) {
                engine
                    .update_activity_metadata(
                        id,
                        Some(1_600_000_000 + *n as i64 * 86_400),
                        Some("probe"),
                        Some(POINTS as f64 * STEP_M),
                        Some(POINTS as i64),
                    )
                    .expect("metadata");
                offsets.push(all.len() as u32);
                all.extend_from_slice(&times);
            }
            if timed {
                engine.set_time_streams_flat(&ids, &all, &offsets);
            }
        })
        .expect("engine");
    }
}

// ------------------------------------------------------------ report

fn mb(bytes: usize) -> f64 {
    bytes as f64 / (1 << 20) as f64
}

fn status_kb(field: &str) -> usize {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| {
            status.lines().find(|l| l.starts_with(field)).and_then(|l| {
                l.split_whitespace()
                    .nth(1)
                    .and_then(|kb| kb.parse::<usize>().ok())
            })
        })
        .unwrap_or(0)
}

/// The engine's frames at `ip`, innermost first, each as `function (file:line)`.
fn frame_names(ip: usize) -> Vec<String> {
    let mut names = Vec::new();
    backtrace::resolve((ip.saturating_sub(1)) as *mut std::ffi::c_void, |symbol| {
        let Some(file) = symbol.filename().and_then(|f| f.to_str()) else {
            return;
        };
        let Some(at) = ["/veloqrs/src/", "/tracematch/src/"]
            .iter()
            .find_map(|root| file.find(root).map(|i| &file[i + 1..]))
        else {
            return;
        };
        let name = symbol.name().map_or(String::new(), |n| format!("{n:#}"));
        let name = name.split('<').next().unwrap_or("").to_string();
        let line = symbol.lineno().unwrap_or(0);
        names.push(format!("{name} ({at}:{line})"));
    });
    names
}

fn holders(snapshot: &Snapshot, stacks: &HashMap<u64, Vec<usize>>, depth: usize, top: usize) {
    let mut names: HashMap<usize, Vec<String>> = HashMap::new();
    let mut merged: HashMap<String, usize> = HashMap::new();
    for (hash, bytes) in &snapshot.by_stack {
        if *bytes == 0 {
            continue;
        }
        let mut key: Vec<String> = Vec::new();
        for ip in &stacks[hash] {
            for name in names.entry(*ip).or_insert_with(|| frame_names(*ip)) {
                if key.len() < depth && key.last() != Some(name) {
                    key.push(name.clone());
                }
            }
        }
        if key.is_empty() {
            key.push("(no engine frame)".to_string());
        }
        *merged.entry(key.join(" < ")).or_default() += bytes;
    }
    let mut rows: Vec<(String, usize)> = merged.into_iter().collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1));
    println!(
        "    live {:.1} MB, in filed blocks {:.1} MB, below the filing size or from before {:.1} MB",
        mb(snapshot.live),
        mb(snapshot.tracked),
        mb(snapshot.live.saturating_sub(snapshot.tracked))
    );
    for (key, bytes) in rows.iter().take(top) {
        if *bytes * 200 < snapshot.live {
            break;
        }
        println!("    {:8.1} MB  {key}", mb(*bytes));
    }
}

fn wait_for_detect() {
    let deadline = Instant::now() + Duration::from_secs(3 * 3600);
    loop {
        let busy = SECTION_DETECTION_HANDLE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some();
        if !busy {
            return;
        }
        assert!(Instant::now() < deadline, "the detect never ended");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn measured_detect(label: &str, stored: u32, stacks_on: bool, depth: usize, top: usize) {
    wait_for_detect();
    std::thread::sleep(Duration::from_millis(500));
    let _ = std::fs::write("/proc/self/clear_refs", "5");
    let baseline = LIVE.load(Ordering::Relaxed);
    for peak in &PHASE_PEAK {
        peak.store(0, Ordering::Relaxed);
    }
    if stacks_on {
        *TABLE.lock().unwrap() = Some(Table::default());
        TRACKING.store(true, Ordering::Relaxed);
    }
    *STARTED.lock().unwrap() = Some(Instant::now());
    enter(0);
    let started = Instant::now();
    let install = veloqrs::persistence::engine_install();
    conditioning::note_stored_for(install, stored);
    assert!(
        conditioning::condition_pending(),
        "the detect did not start"
    );
    wait_for_detect();
    enter(6);
    let took = started.elapsed();
    TRACKING.store(false, Ordering::Relaxed);
    let table = TABLE.lock().unwrap().take();
    let sections = with_persistent_engine(|engine| engine.get_sections().len()).unwrap_or(0);
    INSIDE.with(|inside| inside.set(true));
    println!(
        "\n== {label}: {:.1} s, {sections} sections, baseline {:.1} MB live, resident peak {:.0} MB, resident now {:.0} MB",
        took.as_secs_f64(),
        mb(baseline),
        status_kb("VmHWM:") as f64 / 1024.0,
        status_kb("VmRSS:") as f64 / 1024.0,
    );
    println!("  phase      peak live MB   above baseline MB");
    for (phase, name) in PHASES.iter().enumerate().take(6) {
        let peak = PHASE_PEAK[phase].load(Ordering::Relaxed);
        println!(
            "  {name:<9} {:13.1}   {:17.1}",
            mb(peak),
            mb(peak.saturating_sub(baseline))
        );
    }
    if let Some(table) = table {
        for (phase, name) in PHASES.iter().enumerate().take(6) {
            if let Some(snapshot) = &table.snapshots[phase] {
                println!("\n  holders at the peak of {name} ({label}):");
                holders(snapshot, &table.stacks, depth, top);
            }
        }
        drop(table);
    }
    INSIDE.with(|inside| inside.set(false));
}

fn env_usize(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn main() {
    let n = env_usize("PROBE_N", 500);
    let extra = env_usize("PROBE_EXTRA", 25);
    let stacks_on = env_usize("PROBE_STACKS", 1) != 0;
    let depth = env_usize("PROBE_DEPTH", 6);
    let top = env_usize("PROBE_TOP", 25);
    MIN_TRACKED.store(env_usize("PROBE_MIN", 256), Ordering::Relaxed);
    ECHO.store(env_usize("PROBE_LOG", 0) != 0, Ordering::Relaxed);
    let threads = env_usize("PROBE_THREADS", 0);
    if threads > 0 {
        // Before the engine names its own pool, which is sized from this machine's cores.
        rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build_global()
            .expect("the first pool built");
    }
    log::set_logger(&LOGGER).expect("the only logger");
    log::set_max_level(log::LevelFilter::Info);

    let dir = tempfile::Builder::new()
        .prefix("detect-heap-")
        .tempdir_in(std::env::var("PROBE_DIR").unwrap_or_else(|_| ".".to_string()))
        .expect("a folder for the library");
    let path = dir.path().join("routes.db");
    assert!(persistent_engine_init(path.to_string_lossy().into_owned()));

    println!(
        "{n} activities of {POINTS} points on {ROUTES} routes, {} pool threads, stacks {}",
        rayon::current_num_threads(),
        if stacks_on { "filed" } else { "off" }
    );
    store(0, n, true);
    measured_detect("cold", n as u32, stacks_on, depth, top);
    if extra > 0 {
        // The run's driver looks once more for owed work after it applies.
        wait_for_detect();
        std::thread::sleep(Duration::from_secs(1));
        wait_for_detect();
        // Untimed extras show the fold a warm cache: a stored stream drops it.
        store(n, extra, env_usize("PROBE_EXTRA_TIMED", 1) != 0);
        measured_detect(&format!("{extra} new"), extra as u32, stacks_on, depth, top);
    }
}
