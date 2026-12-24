//! Opens a copy of a library an earlier release wrote and reports what the
//! first open costs: the time `persistent_engine_init` takes, the largest the
//! library's files grow to while it runs, and how long the work it starts
//! keeps writing with no credential held.
//!
//!     cargo run --release --example first_open_report -- <library.db> <scratch dir>
//!
//! The library is copied into the scratch directory and opened there, so the
//! file named is never written. Nothing is asked of the network: no credential
//! is given, so every pass that needs one stays owed.
//!
//! With `--recount` as a third argument the copy is opened by an engine no
//! process-wide open has installed, and the recount of stored traversals that
//! open starts is waited for and timed.

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use veloqrs::persistence::persistent_engine_ffi::{last_init_outcome, persistent_engine_init};

fn size_of(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| entry.metadata().ok())
                .map(|meta| meta.len())
                .sum()
        })
        .unwrap_or(0)
}

fn digest(path: &Path) -> String {
    let Ok(conn) =
        rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return String::new();
    };
    conn.query_row(
        "SELECT (SELECT COUNT(*) FROM sections) || ' sections, '
             || (SELECT COUNT(*) FROM section_activities) || ' traversals, '
             || (SELECT COUNT(*) FROM gps_tracks) || ' tracks, data_version '
             || (SELECT * FROM pragma_data_version)",
        [],
        |row| row.get(0),
    )
    .unwrap_or_default()
}

fn main() {
    let _ = env_logger::builder().try_init();
    let mut args = std::env::args().skip(1);
    let (Some(source), Some(scratch)) = (args.next(), args.next()) else {
        eprintln!("usage: first_open_report <library.db> <scratch dir>");
        std::process::exit(2);
    };
    let scratch = Path::new(&scratch);
    let _ = std::fs::remove_dir_all(scratch);
    std::fs::create_dir_all(scratch).expect("scratch directory");
    let live = scratch.join("routes.db");
    std::fs::copy(&source, &live).expect("copy the library");
    let start_size = size_of(scratch);

    if args.next().as_deref() == Some("--recount") {
        let began = Instant::now();
        let mut engine =
            veloqrs::PersistentEngine::new(live.to_str().expect("path")).expect("open");
        engine.load().expect("load");
        let loaded = began.elapsed();
        let report = engine.wait_for_pass_recount();
        println!(
            "loaded in {} ms, recount {} ms: {}",
            loaded.as_millis(),
            (began.elapsed() - loaded).as_millis(),
            report.map_or_else(
                || "none was owed".to_string(),
                |r| format!(
                    "{} sections, complete {}, {} members unreadable",
                    r.sections, r.complete, r.unreadable
                )
            )
        );
        println!("{}", digest(&live));
        return;
    }

    let peak = Arc::new(AtomicU64::new(start_size));
    let stop = Arc::new(AtomicBool::new(false));
    let sampler = {
        let (peak, stop, dir) = (peak.clone(), stop.clone(), scratch.to_path_buf());
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                peak.fetch_max(size_of(&dir), Ordering::Relaxed);
                std::thread::sleep(Duration::from_millis(5));
            }
        })
    };

    let began = Instant::now();
    let opened = persistent_engine_init(live.to_str().expect("path").to_string());
    let init = began.elapsed();
    println!(
        "init {opened} in {} ms, {:?}",
        init.as_millis(),
        last_init_outcome()
    );
    println!(
        "size at start {} KB, peak during init {} KB, after init {} KB",
        start_size / 1024,
        peak.load(Ordering::Relaxed) / 1024,
        size_of(scratch) / 1024
    );

    // The owed work runs on its own threads. It is taken as settled once the
    // database has not changed for half a minute.
    let mut last = digest(&live);
    let mut last_change = Instant::now();
    while last_change.elapsed() < Duration::from_secs(30)
        && began.elapsed() < Duration::from_secs(1_200)
    {
        std::thread::sleep(Duration::from_secs(1));
        let now = digest(&live);
        if now != last {
            println!("[{:>4} s] {now}", began.elapsed().as_secs());
            last = now;
            last_change = Instant::now();
        }
    }
    stop.store(true, Ordering::Relaxed);
    let _ = sampler.join();
    println!(
        "settled {} s after the open began; peak {} KB, now {} KB",
        (last_change - began).as_secs(),
        peak.load(Ordering::Relaxed) / 1024,
        size_of(scratch) / 1024
    );
}
