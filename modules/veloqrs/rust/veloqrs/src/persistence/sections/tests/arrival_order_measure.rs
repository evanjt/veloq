//! Whether a library built from rides arriving over time holds what a library
//! given the same rides at once holds.
//!
//! It feeds the busiest GeoLife logger to a fresh engine in batches of
//! several sizes and in several orders, detecting and regrouping after each
//! batch, then compares the end states: the visible sections, the raw
//! catalogue, the routes, the numbers, and every derived and identity table
//! column by column. It prints what differs and asserts nothing. Nothing here
//! prints a coordinate or a corpus directory name.
//!
//!     cargo test -p veloqrs --release --features real-corpus --lib \
//!         arrival_order_measure -- --nocapture --ignored

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;

use rusqlite::types::ValueRef;
use tracematch::GpsPoint;

use crate::persistence::tables::{TableClass, declared_tables};
use crate::persistence::{PersistentEngine, WorkerPoll};

use super::pass_timing_measure::geolife;

struct Ride {
    id: String,
    sport: String,
    start: i64,
    points: Vec<GpsPoint>,
    seconds: Vec<u32>,
}

fn epoch_of(date: &str) -> Option<i64> {
    let (y, rest) = date.split_once('-')?;
    let (m, rest) = rest.split_once('-')?;
    let d = rest.get(0..2)?;
    let (y, m, d): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    let a = (14 - m) / 12;
    let y2 = y + 4800 - a;
    let m2 = m + 12 * a - 3;
    let jdn = d + (153 * m2 + 2) / 5 + 365 * y2 + y2 / 4 - y2 / 100 + y2 / 400 - 32045;
    Some((jdn - 2_440_588) * 86_400)
}

fn corpus_root() -> PathBuf {
    match std::env::var("TRACEMATCH_CORPUS") {
        Ok(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tracematch"),
    }
}

/// The busiest logger in date order, the shape the public gate folds.
fn load() -> Vec<Ride> {
    load_with(std::env::var("ARRIVAL_ON_GRID").is_ok())
}

fn load_with(on_grid: bool) -> Vec<Ride> {
    let root = std::env::var("LAB_GEOLIFE_DIR")
        .ok()
        .filter(|p| !p.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| corpus_root().join("geolife/Geolife Trajectories 1.3/Data"));
    assert!(root.is_dir(), "GeoLife directory missing");
    let (trajectories, _) = geolife::load_geolife(&root, 200, 120);
    let user_of = |id: &str| {
        id.split_once('_')
            .map(|(u, _)| u.to_string())
            .unwrap_or_default()
    };
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for t in &trajectories {
        *counts.entry(user_of(&t.id)).or_default() += 1;
    }
    let busiest = counts
        .iter()
        .max_by_key(|(user, n)| (**n, std::cmp::Reverse((*user).clone())))
        .map(|(user, _)| user.clone())
        .expect("one user");
    let mut mine: Vec<_> = trajectories
        .into_iter()
        .filter(|t| user_of(&t.id) == busiest)
        .collect();
    mine.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
    // With ARRIVAL_ON_GRID set, every point is given on the grid a stored
    // track is read back on, so a signature built from the incoming points
    // and one built from the stored track read the same ground.
    let snap = |v: f64| (v * 1e6).round() as i64 as f64 / 1e6;
    mine.into_iter()
        .enumerate()
        .map(|(i, mut t)| {
            if on_grid {
                for p in &mut t.points {
                    p.latitude = snap(p.latitude);
                    p.longitude = snap(p.longitude);
                }
            }
            (i, t)
        })
        .map(|(i, t)| Ride {
            // Renamed so no corpus id is printed.
            id: format!("ride{i:03}"),
            sport: t.sport,
            // A start per ride, in corpus order within a day.
            start: epoch_of(&t.date).unwrap_or(0) + i as i64,
            seconds: t.seconds.iter().map(|s| s.round() as u32).collect(),
            points: t.points,
        })
        .collect()
}

fn digest(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn line_digest(line: &[GpsPoint]) -> u64 {
    let mut bytes = Vec::with_capacity(line.len() * 16);
    for p in line {
        bytes.extend_from_slice(&p.latitude.to_bits().to_le_bytes());
        bytes.extend_from_slice(&p.longitude.to_bits().to_le_bytes());
    }
    digest(&bytes)
}

/// One step as the poll path runs it: store, detect, apply, regroup.
fn step(engine: &mut PersistentEngine, rides: &[&Ride]) {
    for r in rides {
        engine
            .add_activity(r.id.clone(), r.points.clone(), r.sport.clone())
            .expect("add");
        engine
            .update_activity_metadata(&r.id, Some(r.start), None, None, None)
            .expect("metadata");
        if r.seconds.len() == r.points.len() {
            engine.set_time_streams_flat(std::slice::from_ref(&r.id), &r.seconds, &[0]);
        }
    }
    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let (sections, processed) = match main {
        WorkerPoll::Ready(v) => v,
        _ => panic!("the detection worker did not answer"),
    };
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save");
    let _ = engine.get_groups().len();
}

#[derive(Default)]
struct State {
    /// Visible sections without ids: ground, members, visits.
    sections: BTreeSet<String>,
    /// Visible sections' ground alone.
    ground: BTreeSet<String>,
    /// Ground with the id it holds.
    section_ids: BTreeSet<String>,
    /// Ground with the label it is shown under.
    section_labels: BTreeSet<String>,
    /// Ground with its number.
    section_numbers: BTreeSet<String>,
    /// The raw catalogue: ground and members.
    raw: BTreeSet<String>,
    /// Routes without ids: sport and members.
    routes: BTreeSet<String>,
    /// Routes with their representative.
    route_reps: BTreeSet<String>,
    /// Routes with their id.
    route_ids: BTreeSet<String>,
    /// Routes with their number.
    route_numbers: BTreeSet<String>,
    /// Per table and column, the sorted values with ids replaced by ground.
    columns: BTreeMap<(String, String), Vec<String>>,
    /// Per table, whole rows with ids replaced by ground.
    rows: BTreeMap<String, Vec<String>>,
}

fn render(value: ValueRef<'_>, names: &HashMap<String, String>) -> String {
    match value {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => format!("{f:?}"),
        ValueRef::Text(t) => {
            let s = String::from_utf8_lossy(t);
            match names.get(s.as_ref()) {
                Some(n) => n.clone(),
                None if s.len() > 80 => format!("text#{:016x}", digest(t)),
                None => s.into_owned(),
            }
        }
        ValueRef::Blob(b) => format!("blob{}#{:016x}", b.len(), digest(b)),
    }
}

fn read(engine: &mut PersistentEngine) -> State {
    let mut state = State::default();
    let mut names: HashMap<String, String> = HashMap::new();

    let numbers: HashMap<String, i64> = {
        let mut stmt = engine
            .db
            .prepare("SELECT section_id, number FROM section_numbers")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    for s in engine.try_get_sections_by_type(None).expect("sections") {
        let ground = format!(
            "S[{}|p{}|{}mm|{:016x}]",
            s.sport_type,
            s.polyline.len(),
            (s.distance_meters * 1000.0).round() as i64,
            line_digest(&s.polyline)
        );
        let mut members = s.activity_ids.clone();
        members.sort();
        state.sections.insert(format!(
            "{ground} v{} [{}]",
            s.visit_count,
            members.join(",")
        ));
        state.ground.insert(ground.clone());
        state.section_ids.insert(format!("{ground} id={}", s.id));
        state
            .section_labels
            .insert(format!("{ground} name={:?}", s.name));
        state
            .section_numbers
            .insert(format!("{ground} n={:?}", numbers.get(&s.id)));
        names.insert(s.id, ground);
    }
    for s in engine.raw_detection_catalogue() {
        let mut members = s.activity_ids.clone();
        members.sort();
        state.raw.insert(format!(
            "{}|p{}|{}mm|{:016x} v{} [{}]",
            s.sport_type,
            s.polyline.len(),
            (s.distance_meters * 1000.0).round() as i64,
            line_digest(&s.polyline),
            s.visit_count,
            members.join(",")
        ));
    }

    let route_numbers: HashMap<String, i64> = {
        let mut stmt = engine
            .db
            .prepare("SELECT route_id, number FROM route_numbers")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    for g in engine.get_groups().to_vec() {
        let mut members = g.activity_ids.clone();
        members.sort();
        let route = format!("R[{}|{}]", g.sport_type, members.join(","));
        state.routes.insert(route.clone());
        state
            .route_reps
            .insert(format!("{route} rep={}", g.representative_id));
        state.route_ids.insert(format!("{route} id={}", g.group_id));
        state
            .route_numbers
            .insert(format!("{route} n={:?}", route_numbers.get(&g.group_id)));
        names.insert(g.group_id, route);
    }

    for table in declared_tables() {
        if std::env::var("ARRIVAL_ALL_TABLES").is_err()
            && !matches!(table.class, TableClass::Derived | TableClass::Identity)
            && !matches!(table.name, "section_numbers" | "route_numbers")
        {
            continue;
        }
        let Ok(mut stmt) = engine.db.prepare(&format!("SELECT * FROM {}", table.name)) else {
            continue;
        };
        let cols: Vec<String> = stmt.column_names().map(str::to_string).collect();
        let mut by_col: Vec<Vec<String>> = vec![Vec::new(); cols.len()];
        let mut whole: Vec<String> = Vec::new();
        let mut rows = stmt.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            let mut line = Vec::with_capacity(cols.len());
            for (i, col) in cols.iter().enumerate() {
                let v = render(row.get_ref(i).unwrap(), &names);
                line.push(format!("{col}={v}"));
                by_col[i].push(v);
            }
            whole.push(line.join(" "));
        }
        whole.sort();
        state.rows.insert(table.name.to_string(), whole);
        for (col, mut values) in cols.into_iter().zip(by_col) {
            values.sort();
            state.columns.insert((table.name.to_string(), col), values);
        }
    }
    state
}

fn build(rides: &[Ride], order: &[usize], batch: usize, settle: usize) -> State {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    for chunk in order.chunks(batch) {
        let refs: Vec<&Ride> = chunk.iter().map(|&i| &rides[i]).collect();
        step(&mut engine, &refs);
    }
    // Rides far from everything, dated last, one a step: each is an arrival
    // that lets a debounced change apply and rides no section.
    for i in 0..settle {
        let lat = -40.0 + i as f64;
        let filler = Ride {
            id: format!("settle{i}"),
            sport: "Ride".to_string(),
            start: 4_102_444_800 + i as i64 * 86_400,
            points: vec![GpsPoint::new(lat, 150.0), GpsPoint::new(lat, 150.005)],
            seconds: vec![0, 60],
        };
        step(&mut engine, &[&filler]);
    }
    read(&mut engine)
}

fn shuffled(n: usize, seed: u64) -> Vec<usize> {
    let mut order: Vec<usize> = (0..n).collect();
    let mut s = seed;
    for i in (1..n).rev() {
        s = s
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        order.swap(i, ((s >> 33) as usize) % (i + 1));
    }
    order
}

fn set_diff(what: &str, a: &BTreeSet<String>, b: &BTreeSet<String>, show: usize) -> bool {
    let only_a: Vec<&String> = a.difference(b).collect();
    let only_b: Vec<&String> = b.difference(a).collect();
    if only_a.is_empty() && only_b.is_empty() {
        return false;
    }
    println!(
        "  {what}: {} / {} rows, {} only in base, {} only here",
        a.len(),
        b.len(),
        only_a.len(),
        only_b.len()
    );
    for r in only_a.iter().take(show) {
        println!("    base {r}");
    }
    for r in only_b.iter().take(show) {
        println!("    here {r}");
    }
    true
}

fn compare(label: &str, base: &State, here: &State, noise: &BTreeSet<(String, String)>) {
    println!("== {label}");
    let show: usize = std::env::var("ARRIVAL_SHOW")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3);
    let mut any = false;
    any |= set_diff("raw catalogue", &base.raw, &here.raw, show);
    any |= set_diff("visible ground", &base.ground, &here.ground, show);
    any |= set_diff("visible sections", &base.sections, &here.sections, show);
    any |= set_diff("section ids", &base.section_ids, &here.section_ids, show);
    any |= set_diff(
        "section labels",
        &base.section_labels,
        &here.section_labels,
        show,
    );
    any |= set_diff(
        "section numbers",
        &base.section_numbers,
        &here.section_numbers,
        show,
    );
    any |= set_diff("routes", &base.routes, &here.routes, show);
    any |= set_diff(
        "route representatives",
        &base.route_reps,
        &here.route_reps,
        show,
    );
    any |= set_diff("route ids", &base.route_ids, &here.route_ids, show);
    any |= set_diff(
        "route numbers",
        &base.route_numbers,
        &here.route_numbers,
        show,
    );
    let mut tables: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for (key, values) in &base.columns {
        if noise.contains(key) {
            continue;
        }
        if here.columns.get(key) != Some(values) {
            tables.entry(&key.0).or_default().push(&key.1);
        }
    }
    for (table, cols) in &tables {
        any = true;
        println!(
            "  table {table}: {} / {} rows, columns {}",
            base.rows.get(*table).map_or(0, Vec::len),
            here.rows.get(*table).map_or(0, Vec::len),
            cols.join(",")
        );
        if std::env::var("ARRIVAL_ROWS")
            .ok()
            .is_some_and(|v| v.split(',').any(|t| t == *table))
        {
            let a: BTreeSet<String> = base.rows[*table].iter().cloned().collect();
            let b: BTreeSet<String> = here.rows[*table].iter().cloned().collect();
            set_diff("rows", &a, &b, show.max(10));
        }
    }
    if !any {
        println!("  identical");
    }
}

#[test]
#[ignore = "measurement: reads the public corpus from disk and asserts nothing"]
fn arrival_order_measure() {
    let rides = load();
    let n = rides.len();
    let forward: Vec<usize> = (0..n).collect();
    let reverse: Vec<usize> = (0..n).rev().collect();
    println!("{n} rides");

    let only = std::env::var("ARRIVAL_RUN").ok();
    let settles: Vec<usize> = match std::env::var("ARRIVAL_SETTLE").ok() {
        Some(v) => vec![v.parse().expect("a count")],
        None => vec![0, 4],
    };
    for settle in settles {
        println!("#### settle rides after the last batch: {settle}");
        let base = build(&rides, &forward, n, settle);
        let again = build(&rides, &forward, n, settle);
        // Columns that differ between two identical builds: clocks and
        // anything else that is not a function of the input.
        let noise: BTreeSet<(String, String)> = base
            .columns
            .iter()
            .filter(|(k, v)| again.columns.get(*k) != Some(*v))
            .map(|(k, _)| k.clone())
            .collect();
        println!(
            "base: {} visible sections, {} raw, {} routes",
            base.sections.len(),
            base.raw.len(),
            base.routes.len()
        );
        println!("columns that differ between two identical builds:");
        for (t, c) in &noise {
            println!("  {t}.{c}");
        }
        compare("same build twice", &base, &again, &noise);

        let runs: Vec<(String, Vec<usize>, usize)> = vec![
            ("all at once, newest first".into(), reverse.clone(), n),
            ("all at once, shuffled".into(), shuffled(n, 7), n),
            ("date order, batches of 20".into(), forward.clone(), 20),
            ("date order, batches of 5".into(), forward.clone(), 5),
            ("date order, one at a time".into(), forward.clone(), 1),
            ("newest first, batches of 20".into(), reverse.clone(), 20),
            ("newest first, one at a time".into(), reverse.clone(), 1),
            ("shuffled A, batches of 5".into(), shuffled(n, 1), 5),
            ("shuffled B, batches of 5".into(), shuffled(n, 2), 5),
            ("shuffled C, one at a time".into(), shuffled(n, 3), 1),
        ];
        for (label, order, batch) in runs {
            if only.as_ref().is_some_and(|o| !label.contains(o.as_str())) {
                continue;
            }
            let started = std::time::Instant::now();
            let here = build(&rides, &order, batch, settle);
            compare(&label, &base, &here, &noise);
            println!("  ({} s)", started.elapsed().as_secs());
        }
    }
}

/// What a library holds differently when the same rides arrive with points
/// off the grid a stored track is read back on, and on it. A restore hands
/// the engine the stored points, a sync the source's.
///
///     ARRIVAL_ALL_TABLES=1 cargo test -p veloqrs --release --features real-corpus \
///         --lib incoming_precision_measure -- --nocapture --ignored
#[test]
#[ignore = "measurement: reads the public corpus from disk and asserts nothing"]
fn incoming_precision_measure() {
    let as_given = load_with(false);
    let on_grid = load_with(true);
    let n = as_given.len();
    let moved = as_given
        .iter()
        .zip(&on_grid)
        .filter(|(a, b)| {
            a.points
                .iter()
                .zip(&b.points)
                .any(|(p, q)| p.latitude != q.latitude || p.longitude != q.longitude)
        })
        .count();
    println!("{n} rides, {moved} with a point off the grid");
    let order: Vec<usize> = (0..n).collect();
    for (label, batch) in [("all at once", n), ("batches of 20", 20)] {
        let base = build(&as_given, &order, batch, 4);
        let again = build(&as_given, &order, batch, 4);
        let noise: BTreeSet<(String, String)> = base
            .columns
            .iter()
            .filter(|(k, v)| again.columns.get(*k) != Some(*v))
            .map(|(k, _)| k.clone())
            .collect();
        let here = build(&on_grid, &order, batch, 4);
        compare(
            &format!("points on the grid, {label}"),
            &base,
            &here,
            &noise,
        );
    }
}
