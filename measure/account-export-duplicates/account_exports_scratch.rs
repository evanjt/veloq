//! A measurement, not a test: a real library's rides arriving as whole-account
//! archives and as synced pages, in each order, with every library kept on
//! disk for counting afterwards.
//!
//! `ACCOUNT_EXPORTS_DATA` names a directory holding `activities.json` (the
//! activity list as the server sent it) and the archives the scenarios name.
//! Each scenario's library is left at `db/<scenario>.db` under it. Wire it in
//! with `mod account_exports_scratch;` at the end of `net/import/tests.rs`, then
//! `cargo test --lib --profile release-dev account_exports -- --ignored --nocapture`.

use super::*;
use std::path::PathBuf;
use std::time::Instant;

fn data() -> PathBuf {
    PathBuf::from(std::env::var("ACCOUNT_EXPORTS_DATA").expect("ACCOUNT_EXPORTS_DATA is set"))
}

fn open(name: &str) -> u64 {
    let dir = data().join("db");
    std::fs::create_dir_all(&dir).unwrap();
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(dir.join(format!("{name}.db{suffix}")));
    }
    let path = dir.join(format!("{name}.db"));
    assert!(crate::persistence::persistent_engine_ffi::persistent_engine_init(
        path.to_string_lossy().into_owned()
    ));
    crate::persistence::engine_install()
}

fn import(install: u64, archive: &str) {
    let started = Instant::now();
    let ended = import_with(install, &data().join(archive), &AtomicBool::new(false), |_| {});
    let progress = match ended {
        Ok(progress) => progress,
        Err(halted) => {
            println!("  {archive}: halted {:?}", halted.0);
            halted.1
        }
    };
    println!(
        "  {archive}: {:.1}s seen {} stored {} already {} linked {} ambiguous {} failed {} not_activity {} skipped {}",
        started.elapsed().as_secs_f64(),
        progress.seen,
        progress.stored,
        progress.already_stored,
        progress.linked,
        progress.ambiguous,
        progress.failed,
        progress.not_activity,
        progress.skipped
    );
    let mut reasons: HashMap<String, u32> = HashMap::new();
    for failure in &progress.failures {
        *reasons.entry(failure.reason.clone()).or_default() += 1;
    }
    for (reason, count) in reasons {
        println!("    failed x{count}: {reason}");
    }
}

/// Store the whole list as the sync stores its pages, a hundred at a time,
/// oldest page last as the server orders them.
fn sync(install: u64) {
    let started = Instant::now();
    let text = std::fs::read_to_string(data().join("activities.json")).unwrap();
    let list: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap();
    let mut ambiguous = 0;
    let mut skipped = 0;
    for page in list.chunks(100) {
        let mut items = Vec::new();
        for value in page {
            let body = value.to_string();
            let record: crate::net::intervals::wire::ActivityRecord =
                serde_json::from_str(&body).unwrap();
            items.push((record, body));
        }
        let named: Vec<String> = items.iter().map(|(r, _)| r.id.clone()).collect();
        ambiguous += test_engine(install, |e| {
            let local = e.local_ids_for_intervals_ids(&named).unwrap();
            let mut bodies = Vec::new();
            let mut metrics = Vec::new();
            let mut fetched = Vec::new();
            for (mut record, body) in items {
                let Some(date) = crate::net::sync::start_date_to_timestamp(
                    record.start_date_local.as_deref(),
                ) else {
                    skipped += 1;
                    continue;
                };
                fetched.push(record.id.clone());
                if let Some(key) = local.get(&record.id) {
                    record.id = key.clone();
                }
                bodies.push((record.id.clone(), date, body));
                metrics.push(crate::net::intervals::activity_metrics_row(record, date));
            }
            e.store_synced_activity_bodies("i1", &bodies, &fetched, metrics)
                .unwrap()
        })
        .unwrap();
    }
    println!(
        "  sync: {:.1}s activities {} ambiguous {ambiguous} skipped {skipped}",
        started.elapsed().as_secs_f64(),
        list.len()
    );
}

fn rows(install: u64) {
    let counts = test_engine(install, |e| {
        let count = |sql: &str| e.db.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
        (
            count("SELECT COUNT(*) FROM activity_bodies"),
            count("SELECT COUNT(*) FROM activity_bodies WHERE activity_id LIKE 'src-file-%'"),
            count("SELECT COUNT(DISTINCT activity_id) FROM ride_sources WHERE kind = 'intervals'"),
        )
    })
    .unwrap();
    println!(
        "  rows {} of which file-keyed {} holding an intervals.icu id {}",
        counts.0, counts.1, counts.2
    );
}

fn scenario(name: &str, steps: &[&str]) {
    println!("{name}");
    let install = open(name);
    for step in steps {
        if *step == "sync" {
            sync(install);
        } else {
            import(install, step);
        }
        rows(install);
    }
    crate::persistence::clear_persistent_engine();
}

#[test]
#[ignore = "a measurement over a real library"]
fn account_exports_in_every_order() {
    let _serial = crate::test_globals::serial_global_state();
    let only = std::env::var("ACCOUNT_EXPORTS_ONLY").ok();
    let scenarios: &[(&str, &[&str])] = &[
        ("device-archive-alone", &["device-export.zip"]),
        ("platform-archive-alone", &["platform-export.zip"]),
        ("recoded-alone", &["recoded.zip"]),
        ("archive-then-sync", &["device-export.zip", "sync"]),
        ("sync-then-archive", &["sync", "device-export.zip"]),
        ("platform-then-sync", &["platform-export.zip", "sync"]),
        ("sync-then-platform", &["sync", "platform-export.zip"]),
        ("recoded-then-sync", &["recoded.zip", "sync"]),
        ("sync-then-recoded", &["sync", "recoded.zip"]),
        ("archive-twice", &["device-export.zip", "device-export.zip"]),
        ("two-archives", &["device-export.zip", "platform-export.zip"]),
        ("two-encodings", &["device-export.zip", "recoded.zip"]),
        ("two-encodings-reversed", &["recoded.zip", "device-export.zip"]),
        (
            "everything",
            &["sync", "device-export.zip", "platform-export.zip", "recoded.zip", "sync"],
        ),
    ];
    for (name, steps) in scenarios {
        if only.as_deref().is_none_or(|only| only.split(',').any(|o| o == *name)) {
            scenario(name, steps);
        }
    }
}
