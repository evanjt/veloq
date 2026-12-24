//! What damage to a stored library costs, measured on a synthetic library.
//!
//! Builds a library of rides read from files (activity row, body, track,
//! series and the kept original of each), then measures:
//!
//! 1. `PRAGMA quick_check` and `PRAGMA integrity_check` over the whole file;
//! 2. one flipped bit in each blob kind: whether its reader refuses it, reads
//!    the same value, or reads a different value with no error;
//! 3. one flipped bit, and one overwritten page, inside the database file:
//!    what the two pragmas and an engine open say;
//! 4. a quarantine: how long the salvage takes and which tables come across;
//! 5. a rebuild of a library at this build's version with one series page
//!    lost: how long the open takes, and the catalogue copy after it.
//!
//! Usage:
//!   cargo run --release -p veloqrs --example library_damage
//!
//! Optional:
//!   VELOQ_RIDES=4000        rides in the library
//!   VELOQ_POINTS=3600       samples per ride
//!   VELOQ_ORIGINAL_KB=120   size of each kept original before deflate
//!   VELOQ_KEEP=/dir         build the library there and keep it

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use rusqlite::{Connection, params};
use veloqrs::GpsPoint;
use veloqrs::persistence::codec;
use veloqrs::persistence::originals::{keep_original, original_of};
use veloqrs::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work as init;

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

fn env_usize(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn track(rng: &mut Rng, points: usize) -> Vec<GpsPoint> {
    let (mut lat, mut lng, mut ele) = (46.5 + rng.below(1000) as f64 * 1e-4, 6.6, 400.0);
    (0..points)
        .map(|_| {
            lat += (rng.below(21) as f64 - 10.0) * 1e-5;
            lng += (rng.below(21) as f64 - 6.0) * 1e-5;
            ele += (rng.below(5) as f64 - 2.0) * 0.2;
            GpsPoint {
                latitude: lat,
                longitude: lng,
                elevation: Some(ele),
            }
        })
        .collect()
}

fn series(rng: &mut Rng, kind: &str, points: usize) -> Vec<Option<f64>> {
    let mut v = match kind {
        "heartrate" => 140.0,
        "watts" => 200.0,
        "cadence" => 85.0,
        "altitude" => 400.0,
        _ => 0.0,
    };
    (0..points)
        .map(|i| {
            match kind {
                "time" => v = i as f64,
                "distance" => v += 7.0 + rng.below(20) as f64 * 0.1,
                "velocity_smooth" => v = 7.0 + rng.below(200) as f64 * 0.01,
                "watts" => v = 150.0 + rng.below(120) as f64,
                _ => v += rng.below(3) as f64 - 1.0,
            }
            Some(v)
        })
        .collect()
}

const KINDS: [&str; 7] = [
    "time",
    "distance",
    "heartrate",
    "watts",
    "cadence",
    "velocity_smooth",
    "altitude",
];

/// Bytes that deflate to about half, like a FIT file does.
fn original(rng: &mut Rng, len: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(len);
    let mut v = 0u8;
    while out.len() < len {
        let r = rng.next();
        if r & 1 == 0 {
            v = v.wrapping_add((r >> 8) as u8 & 3);
            out.push(v);
        } else {
            out.push((r >> 16) as u8);
        }
    }
    out
}

fn build(db: &Path, rides: usize, points: usize, original_len: usize) {
    let mut conn = Connection::open(db).unwrap();
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let base = 1_600_000_000i64;
    let tx = conn.transaction().unwrap();
    for i in 0..rides {
        let id = format!("src-file-{i:05}");
        let date = base + i as i64 * 6 * 3600;
        let line = track(&mut rng, points);
        tx.execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                    start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 46.4, 46.7, 6.5, 7.0, ?2, ?3, 30000, ?4)",
            params![id, date, format!("Ride {i}"), points as i64],
        )
        .unwrap();
        let body = serde_json::json!({
            "id": id, "type": "Ride", "name": format!("Ride {i}"),
            "start_date_local": "2020-09-13T12:00:00", "distance": 30000.0,
            "moving_time": points, "elapsed_time": points, "total_elevation_gain": 320.0,
            "average_heartrate": 141, "max_heartrate": 178, "average_watts": 205,
            "icu_training_load": 62, "device_name": "Head unit", "source": "FILE",
            "padding": "x".repeat(900),
        })
        .to_string();
        tx.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            params![id, date, body],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?1, ?2, ?3)",
            params![id, codec::serialize_track_points(&line), points as i64],
        )
        .unwrap();
        for kind in KINDS {
            let values = series(&mut rng, kind, points);
            tx.execute(
                "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
                 VALUES (?1, ?2, ?3, ?4)",
                params![
                    id,
                    kind,
                    codec::encode_series(&values, codec::series_scale(kind)),
                    points as i64
                ],
            )
            .unwrap();
        }
        let file = original(&mut rng, original_len);
        keep_original(
            &tx,
            &id,
            veloqrs::persistence::SourceKind::Files,
            "fit",
            &file,
            date,
        )
        .unwrap();
        let digest = veloqrs::persistence::ride_sources::file_ref(&file);
        veloqrs::persistence::ride_sources::record(
            &tx,
            &id,
            veloqrs::persistence::SourceKind::Files,
            "",
            &digest,
            date,
        )
        .unwrap();
        tx.execute(
            "INSERT OR REPLACE INTO ride_identity (activity_id, start_local, sport)
             VALUES (?1, ?2, 'Ride')",
            params![id, date],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
        .unwrap();
}

fn pragma(db: &Path, name: &str) -> (String, f64) {
    let conn = Connection::open(db).unwrap();
    let started = Instant::now();
    let verdict = conn
        .prepare(&format!("PRAGMA {name}"))
        .and_then(|mut stmt| {
            let rows: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .flatten()
                .take(3)
                .collect();
            Ok(rows.join(" | "))
        })
        .unwrap_or_else(|e| format!("error: {e}"));
    (verdict, started.elapsed().as_secs_f64() * 1000.0)
}

fn table_counts(db: &Path) -> BTreeMap<String, i64> {
    let conn = Connection::open(db).unwrap();
    let names: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .flatten()
        .collect();
    names
        .into_iter()
        .map(|name| {
            let count = conn
                .query_row(&format!("SELECT COUNT(*) FROM \"{name}\""), [], |r| {
                    r.get(0)
                })
                .unwrap_or(-1);
            (name, count)
        })
        .collect()
}

#[derive(Default)]
struct Flips {
    refused: usize,
    same: usize,
    different: usize,
}

impl Flips {
    fn print(&self, label: &str) {
        let total = (self.refused + self.same + self.different) as f64;
        println!(
            "  {label:<22} refused {:5.1} %   same value {:5.1} %   different value, no error {:5.1} %",
            self.refused as f64 * 100.0 / total,
            self.same as f64 * 100.0 / total,
            self.different as f64 * 100.0 / total,
        );
    }
}

fn flip(bytes: &[u8], rng: &mut Rng) -> Vec<u8> {
    let mut out = bytes.to_vec();
    let at = rng.below(out.len());
    out[at] ^= 1 << rng.below(8);
    out
}

fn blob_flips(points: usize, original_len: usize) {
    const TRIALS: usize = 5000;
    let mut rng = Rng(0xD1B5_4A32_D192_ED03);

    let line = track(&mut rng, points);
    let stored = codec::serialize_track_points(&line);
    let clean = codec::deserialize_points(&stored).unwrap();
    let mut tracks = Flips::default();
    for _ in 0..TRIALS {
        match codec::deserialize_points(&flip(&stored, &mut rng)) {
            Err(_) => tracks.refused += 1,
            Ok(read) if read == clean => tracks.same += 1,
            Ok(_) => tracks.different += 1,
        }
    }
    tracks.print("track");

    let values = series(&mut rng, "heartrate", points);
    let stored = codec::encode_series(&values, 1.0);
    let clean = codec::decode_series(&stored).unwrap();
    let mut streams = Flips::default();
    for _ in 0..TRIALS {
        match codec::decode_series(&flip(&stored, &mut rng)) {
            None => streams.refused += 1,
            Some(read) if read == clean => streams.same += 1,
            Some(_) => streams.different += 1,
        }
    }
    streams.print("series");

    let body = serde_json::json!({
        "id": "r", "type": "Ride", "name": "Morning ride", "distance": 30000.0,
        "moving_time": 3600, "average_heartrate": 141, "average_watts": 205,
        "icu_training_load": 62, "start_date_local": "2020-09-13T12:00:00",
    })
    .to_string();
    let clean: serde_json::Value = serde_json::from_str(&body).unwrap();
    let mut bodies = Flips::default();
    for _ in 0..TRIALS {
        let flipped = flip(body.as_bytes(), &mut rng);
        match std::str::from_utf8(&flipped)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        {
            None => bodies.refused += 1,
            Some(read) if read == clean => bodies.same += 1,
            Some(_) => bodies.different += 1,
        }
    }
    bodies.print("body (JSON text)");

    // A migrated file, so the writer finds every table it stamps.
    let scratch = tempfile::TempDir::new().unwrap();
    let path = scratch.path().join("flips.db");
    let mut engine = veloqrs::PersistentEngine::new(path.to_str().unwrap()).unwrap();
    engine
        .add_activity("r".to_string(), track(&mut rng, 20), "Ride".to_string())
        .unwrap();
    drop(engine);
    let conn = Connection::open(&path).unwrap();
    let file = original(&mut rng, original_len);
    keep_original(
        &conn,
        "r",
        veloqrs::persistence::SourceKind::Files,
        "fit",
        &file,
        0,
    )
    .unwrap();
    let stored: Vec<u8> = conn
        .query_row("SELECT body FROM ride_originals", [], |r| r.get(0))
        .unwrap();
    let mut originals = Flips::default();
    for _ in 0..500 {
        conn.execute(
            "UPDATE ride_originals SET body = ?1",
            params![flip(&stored, &mut rng)],
        )
        .unwrap();
        match original_of(&conn, "r").unwrap() {
            None => originals.refused += 1,
            Some(read) if read == file => originals.same += 1,
            Some(_) => originals.different += 1,
        }
    }
    originals.print("kept original");
}

fn copy_db(from: &Path, to: &Path) {
    fs::copy(from, to).unwrap();
    for suffix in ["-wal", "-shm"] {
        let _ = fs::remove_file(format!("{}{suffix}", to.display()));
    }
}

/// The first page of the overflow chain of one row's blob, read through
/// `dbstat`-free means: the page that holds a marker value written into it.
fn page_holding(db: &Path, needle: &[u8]) -> Option<usize> {
    let bytes = fs::read(db).unwrap();
    bytes
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|at| at / 4096)
}

fn init_report(db: &Path, label: &str) {
    let started = Instant::now();
    let opened = init(db.to_string_lossy().into_owned());
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    let quarantined = fs::read_dir(db.parent().unwrap())
        .unwrap()
        .flatten()
        .any(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with(&*db.file_name().unwrap().to_string_lossy())
                && name.contains(".corrupt-")
        });
    let rides = Connection::open(db)
        .and_then(|c| {
            c.query_row("SELECT COUNT(*) FROM activities", [], |r| {
                r.get::<_, i64>(0)
            })
        })
        .map(|n| n.to_string())
        .unwrap_or_else(|e| format!("error: {e}"));
    println!(
        "  {label}: init {opened} in {ms:.0} ms, quarantined {quarantined}, activities readable {rides}"
    );
}

fn page_damage(library: &Path, dir: &Path) {
    let page_size = 4096usize;
    let pages = fs::metadata(library).unwrap().len() as usize / page_size;
    let mut rng = Rng(0xA076_1D64_78BD_642F);

    // One bit inside a blob's overflow page.
    let db = dir.join("bitflip.db");
    copy_db(library, &db);
    let conn = Connection::open(&db).unwrap();
    let (key, body): (String, Vec<u8>) = conn
        .query_row(
            "SELECT activity_id, body FROM ride_originals LIMIT 1 OFFSET 100",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    drop(conn);
    let needle = &body[body.len() / 2..body.len() / 2 + 32];
    let page = page_holding(&db, needle).expect("blob bytes on disk");
    let mut bytes = fs::read(&db).unwrap();
    let at = bytes
        .windows(needle.len())
        .position(|w| w == needle)
        .unwrap();
    bytes[at + 7] ^= 0x10;
    fs::write(&db, &bytes).unwrap();
    let (quick, _) = pragma(&db, "quick_check");
    let (full, _) = pragma(&db, "integrity_check");
    let conn = Connection::open(&db).unwrap();
    let read = original_of(&conn, &key).unwrap();
    drop(conn);
    println!(
        "  one bit in an original's overflow page (page {page} of {pages}): quick_check '{quick}', integrity_check '{full}', original_of -> {}",
        if read.is_some() { "Some" } else { "None" }
    );
    init_report(&db, "    engine open");

    // One bit inside a track blob.
    let db = dir.join("trackflip.db");
    copy_db(library, &db);
    let conn = Connection::open(&db).unwrap();
    let (key, blob): (String, Vec<u8>) = conn
        .query_row(
            "SELECT activity_id, track_data FROM gps_tracks LIMIT 1 OFFSET 200",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    drop(conn);
    let needle = &blob[blob.len() / 2..blob.len() / 2 + 32];
    let mut bytes = fs::read(&db).unwrap();
    let at = bytes
        .windows(needle.len())
        .position(|w| w == needle)
        .unwrap();
    bytes[at + 5] ^= 0x04;
    fs::write(&db, &bytes).unwrap();
    let (quick, _) = pragma(&db, "quick_check");
    let (full, _) = pragma(&db, "integrity_check");
    let conn = Connection::open(&db).unwrap();
    let after: Vec<u8> = conn
        .query_row(
            "SELECT track_data FROM gps_tracks WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    let verdict = match (
        codec::deserialize_points(&blob),
        codec::deserialize_points(&after),
    ) {
        (Ok(a), Ok(b)) if a == b => "same points".to_string(),
        (Ok(a), Ok(b)) => {
            let worst = a
                .iter()
                .zip(&b)
                .map(|(p, q)| {
                    ((p.latitude - q.latitude).abs() + (p.longitude - q.longitude).abs())
                        * 111_000.0
                })
                .fold(0.0, f64::max);
            format!("different points, no error, worst shift {worst:.0} m")
        }
        (_, Err(e)) => format!("refused: {e}"),
        _ => "unreadable before".to_string(),
    };
    println!(
        "  one bit in a track blob: quick_check '{quick}', integrity_check '{full}', read -> {verdict}"
    );

    // Whole pages overwritten with noise, at random places in the file.
    let mut outcomes: BTreeMap<String, usize> = BTreeMap::new();
    for trial in 0..20 {
        let db = dir.join(format!("page{trial}.db"));
        copy_db(library, &db);
        let page = 2 + rng.below(pages - 2);
        let mut bytes = fs::read(&db).unwrap();
        for b in &mut bytes[page * page_size..(page + 1) * page_size] {
            *b = rng.next() as u8;
        }
        fs::write(&db, &bytes).unwrap();
        let (quick, _) = pragma(&db, "quick_check");
        let quick = if quick == "ok" {
            "ok"
        } else {
            "reports damage"
        };
        let opened = init(db.to_string_lossy().into_owned());
        let quarantined = fs::read_dir(dir).unwrap().flatten().any(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with(&format!("page{trial}.db.corrupt-"))
        });
        *outcomes
            .entry(format!(
                "quick_check {quick}, init {opened}, quarantined {quarantined}"
            ))
            .or_default() += 1;
        for entry in fs::read_dir(dir).unwrap().flatten() {
            if entry
                .file_name()
                .to_string_lossy()
                .starts_with(&format!("page{trial}.db"))
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    println!("  one random page overwritten with noise, 20 trials:");
    for (outcome, n) in outcomes {
        println!("    {n:2} x {outcome}");
    }
}

/// Overwrite the root page of `activities` and of each of its indexes, so the
/// load reads the file as corrupt and every other table stays readable.
fn ruin_catalogue(db: &Path) {
    let conn = Connection::open(db).unwrap();
    let roots: Vec<i64> = conn
        .prepare(
            "SELECT rootpage FROM sqlite_master WHERE tbl_name = 'activities' AND rootpage > 0",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .flatten()
        .collect();
    drop(conn);
    let mut bytes = fs::read(db).unwrap();
    for root in roots {
        let start = (root as usize - 1) * 4096;
        bytes[start..start + 4096].fill(0xFF);
    }
    fs::write(db, bytes).unwrap();
}

fn quarantine(library: &Path, dir: &Path) {
    let db = dir.join("quarantine.db");
    copy_db(library, &db);
    let before = table_counts(&db);
    ruin_catalogue(&db);
    let started = Instant::now();
    let opened = init(db.to_string_lossy().into_owned());
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    let report = veloqrs::objects::quarantine::take_quarantine_report();
    println!("  init {opened} in {ms:.0} ms, report {report:?}");
    let after = table_counts(&db);
    println!("  {:<24} {:>8} {:>8}", "table", "before", "after");
    for (name, was) in &before {
        let now = after.get(name).copied().unwrap_or(-1);
        if *was > 0 || now > 0 {
            println!("  {name:<24} {was:>8} {now:>8}");
        }
    }
    let size = |p: &Path| fs::metadata(p).map(|m| m.len()).unwrap_or(0) as f64 / 1e6;
    println!("  fresh file {:.1} MB", size(&db));
    let conn = Connection::open(&db).unwrap();
    let settled: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM ride_sources s WHERE s.kind = 'files'
               AND NOT EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = s.activity_id)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    println!("  file sources held with no ride row behind them: {settled}");
}

/// The first leaf page of `table`, reached from its root by the first child
/// of each interior page.
fn first_leaf(db: &Path, table: &str) -> usize {
    let conn = Connection::open(db).unwrap();
    let mut page: usize = conn
        .query_row(
            "SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [table],
            |r| r.get::<_, i64>(0),
        )
        .unwrap() as usize;
    drop(conn);
    let bytes = fs::read(db).unwrap();
    loop {
        let at = (page - 1) * 4096;
        let header = &bytes[at..at + 4096];
        if header[0] != 0x05 {
            return page;
        }
        let cell = u16::from_be_bytes([header[12], header[13]]) as usize;
        page = u32::from_be_bytes([
            header[cell],
            header[cell + 1],
            header[cell + 2],
            header[cell + 3],
        ]) as usize;
    }
}

/// A library at this build's version with one series leaf page lost, rebuilt
/// on the launch after the scheduled check found it: how long the carry of
/// every readable row takes and what the fresh file holds.
fn rebuild_at_this_version(library: &Path, dir: &Path) {
    let db = dir.join("rebuild.db");
    copy_db(library, &db);
    let before = table_counts(&db);
    let leaf = first_leaf(&db, "activity_streams");
    let mut bytes = fs::read(&db).unwrap();
    bytes[(leaf - 1) * 4096..leaf * 4096].fill(0xFF);
    fs::write(&db, bytes).unwrap();
    let db_str = db.to_string_lossy().into_owned();
    let conn = Connection::open(&db).unwrap();
    let check = veloqrs::persistence::library_check::run_check(&conn, &db_str).unwrap();
    drop(conn);
    println!(
        "  series leaf page {leaf} lost, check found damage: {}",
        check.damaged
    );
    let started = Instant::now();
    let opened = init(db_str);
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    let started = Instant::now();
    veloqrs::persistence::library::carry::run_owed();
    let copy_ms = started.elapsed().as_secs_f64() * 1000.0;
    let report = veloqrs::objects::quarantine::take_quarantine_report();
    println!(
        "  init {opened} in {ms:.0} ms, catalogue copy after it {copy_ms:.0} ms, report {report:?}"
    );
    let after = table_counts(&db);
    for name in [
        "activities",
        "activity_bodies",
        "gps_tracks",
        "activity_streams",
        "ride_originals",
    ] {
        println!(
            "  {name:<24} {:>8} {:>8}",
            before.get(name).copied().unwrap_or(0),
            after.get(name).copied().unwrap_or(-1)
        );
    }
}

fn main() {
    let rides = env_usize("VELOQ_RIDES", 4000);
    let points = env_usize("VELOQ_POINTS", 3600);
    let original_len = env_usize("VELOQ_ORIGINAL_KB", 120) * 1024;

    let temp = tempfile::TempDir::new().unwrap();
    let dir: PathBuf = std::env::var("VELOQ_KEEP")
        .map(PathBuf::from)
        .unwrap_or_else(|_| temp.path().to_path_buf());
    fs::create_dir_all(&dir).unwrap();
    let library = dir.join("library.db");

    let started = Instant::now();
    assert!(init(library.to_string_lossy().into_owned()));
    let fresh_ms = started.elapsed().as_secs_f64() * 1000.0;
    let started = Instant::now();
    build(&library, rides, points, original_len);
    println!(
        "library: {rides} rides, {points} samples each, {:.0} MB, built in {:.1} s (fresh init {fresh_ms:.0} ms)",
        fs::metadata(&library).unwrap().len() as f64 / 1e6,
        started.elapsed().as_secs_f64()
    );
    let conn = Connection::open(&library).unwrap();
    for (label, sql) in [
        ("tracks", "SELECT SUM(LENGTH(track_data)) FROM gps_tracks"),
        ("series", "SELECT SUM(LENGTH(data)) FROM activity_streams"),
        ("bodies", "SELECT SUM(LENGTH(raw)) FROM activity_bodies"),
        ("originals", "SELECT SUM(LENGTH(body)) FROM ride_originals"),
    ] {
        let bytes: i64 = conn.query_row(sql, [], |r| r.get(0)).unwrap();
        println!("  {label:<10} {:.1} MB", bytes as f64 / 1e6);
    }
    drop(conn);

    // Cold figures need the page cache empty; this works only where the process may write it (root).
    if std::env::var("VELOQ_DROP_CACHE").is_ok() {
        let _ = std::process::Command::new("sync").status();
        let dropped = fs::write("/proc/sys/vm/drop_caches", "3").is_ok();
        println!("page cache dropped before the checks: {dropped}");
    }

    println!("\nwhole-file checks:");
    for name in ["quick_check", "integrity_check", "quick_check"] {
        let (verdict, ms) = pragma(&library, name);
        println!("  {name:<16} '{verdict}' in {ms:.0} ms");
    }
    let started = Instant::now();
    let conn = Connection::open(&library).unwrap();
    let mut bad = 0;
    let mut stmt = conn
        .prepare("SELECT activity_id FROM ride_originals")
        .unwrap();
    let keys: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .flatten()
        .collect();
    drop(stmt);
    for key in &keys {
        if original_of(&conn, key).unwrap().is_none() {
            bad += 1;
        }
    }
    println!(
        "  every original inflated and digested: {} checked, {bad} bad, {:.0} ms",
        keys.len(),
        started.elapsed().as_secs_f64() * 1000.0
    );
    let started = Instant::now();
    let decoded = conn
        .prepare("SELECT track_data FROM gps_tracks")
        .unwrap()
        .query_map([], |r| r.get::<_, Vec<u8>>(0))
        .unwrap()
        .flatten()
        .filter(|b| codec::deserialize_points(b).is_ok())
        .count();
    let series_ok = conn
        .prepare("SELECT data FROM activity_streams")
        .unwrap()
        .query_map([], |r| r.get::<_, Vec<u8>>(0))
        .unwrap()
        .flatten()
        .filter(|b| codec::decode_series(b).is_some())
        .count();
    println!(
        "  every track and series decoded: {decoded} tracks, {series_ok} series, {:.0} ms",
        started.elapsed().as_secs_f64() * 1000.0
    );
    drop(conn);

    println!("\none flipped bit per blob, by reader:");
    blob_flips(points, original_len);

    println!("\ndamage inside the database file:");
    page_damage(&library, &dir);

    println!("\nquarantine of a library whose catalogue pages are ruined:");
    quarantine(&library, &dir);

    println!("\nrebuild of a library at this build's version with one series page lost:");
    rebuild_at_this_version(&library, &dir);
}
