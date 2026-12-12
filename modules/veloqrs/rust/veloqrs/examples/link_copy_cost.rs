//! What it costs a link client to hold every read answer of a library, and to
//! bring that copy up to date after a week of new activities.
//!
//! The library is one athlete's activity list as the API answers it, stored
//! through the sync's own body write, with the corpus track of each activity
//! that has one and the stream body of each that was downloaded. Sections are
//! detected and routes grouped. The newest `--week` activities are held back,
//! every read a copy would hold is answered and measured, the week is stored,
//! detection runs again, and the same reads are answered again. An answer
//! whose bytes moved is what a client in step would fetch.
//!
//! It reads private downloads that are not in the repository, so it is a
//! diagnostic binary and asserts nothing. No id, name or coordinate is printed.
//!
//!     VELOQ_ACTIVITIES=/path/activities.json VELOQ_STREAMS=/dir/of/bodies \
//!       cargo run --release -p veloqrs --features measure --example link_copy_cost -- --week 7
//!
//! `--take N` keeps the newest N activities, for a quick run.

use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde_json::{Value, json};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::net::types::{ActivityCensusEntry, StreamDto};
use veloqrs::persistence::WorkerPoll;
use veloqrs::remote::protocol::{answer, drop_library_figures};
use veloqrs::{ActivityMetrics, PersistentEngine};

#[path = "../../tracematch/tests/corpus/mod.rs"]
mod corpus;

const CORPUS: &str = "fullcorpus";
const ATHLETE: &str = "measured";
/// A reply text longer than this crosses the link gzipped, as `veloq-link` frames it.
const GZIP_OVER: usize = 4 * 1024;
const STREAM_TYPES: [&str; 13] = [
    "latlng",
    "altitude",
    "fixed_altitude",
    "heartrate",
    "watts",
    "cadence",
    "distance",
    "time",
    "velocity_smooth",
    "grade_smooth",
    "temp",
    "w_bal",
    "ga_velocity",
];

/// One held answer: what it weighs and what it is, so a second walk can tell
/// whether it moved.
struct Held {
    class: &'static str,
    bytes: usize,
    wire: usize,
    digest: u64,
    time: Duration,
    /// The reply itself, kept for the methods whose moved fields are named.
    text: Option<String>,
    /// The digest with the library-wide figures left out.
    own: u64,
}

/// The methods whose moved answers are compared field by field.
const NAMED: [&str; 8] = [
    "activity.detail",
    "activity.summary",
    "activity.preview",
    "activity.sections",
    "section.detail",
    "section.standing",
    "route.detail",
    "route.attempts",
];

struct Walk {
    held: BTreeMap<String, Held>,
    refused: BTreeMap<String, String>,
}

fn wire_len(reply: &str) -> usize {
    if reply.len() <= GZIP_OVER {
        return reply.len();
    }
    let mut gzip = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(6));
    gzip.write_all(reply.as_bytes()).expect("gzip");
    gzip.finish().expect("gzip").len()
}

impl Walk {
    fn ask(
        &mut self,
        conn: &Connection,
        class: &'static str,
        method: &str,
        params: Value,
    ) -> Value {
        let key = format!("{method} {params}");
        let request = json!({ "id": 1, "method": method, "params": params }).to_string();
        let at = Instant::now();
        let reply = answer(conn, &request);
        let time = at.elapsed();
        let mut parsed: Value = serde_json::from_str(&reply).unwrap_or(Value::Null);
        if let Some(error) = parsed.get("error") {
            self.refused
                .entry(method.to_string())
                .or_insert_with(|| error.to_string());
            return Value::Null;
        }
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        reply.hash(&mut hasher);
        let own = if NAMED.contains(&method) || method == "geo.activityOverlay" {
            let mut own = parsed.clone();
            drop_library_figures(&mut own);
            let mut hasher = std::collections::hash_map::DefaultHasher::new();
            own.to_string().hash(&mut hasher);
            hasher.finish()
        } else {
            hasher.clone().finish()
        };
        self.held.insert(
            key,
            Held {
                class,
                bytes: reply.len(),
                wire: wire_len(&reply),
                digest: hasher.finish(),
                time,
                text: NAMED.contains(&method).then(|| reply.clone()),
                own,
            },
        );
        parsed["result"].take()
    }
}

fn ids_of(rows: &Value, names: &[&str]) -> Vec<String> {
    rows.as_array()
        .map(|rows| {
            rows.iter()
                .filter_map(|row| names.iter().find_map(|name| row[name].as_str()))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// Every read a copy of the library would hold, answered once.
fn walk(conn: &Connection, now: i64) -> Walk {
    let mut w = Walk {
        held: BTreeMap::new(),
        refused: BTreeMap::new(),
    };
    let day = 86_400;
    let no_ask = json!({ "unused": null });

    let mut activities: Vec<String> = Vec::new();
    for offset in (0..).step_by(100) {
        let page = w.ask(
            conn,
            "lists",
            "feed.page",
            json!({
                "offset": offset, "limit": 100, "needle": "", "sportFamilies": [],
                "oldestTs": null, "newestTs": null, "minDistance": null, "maxDistance": null,
                "minMovingTime": null, "maxMovingTime": null, "sort": null, "lean": false
            }),
        );
        let ids = ids_of(&page["cards"], &["id"]);
        if !ids.is_empty() {
            w.ask(conn, "lists", "feed.highlights", json!({ "ids": ids }));
        }
        let last = ids.len() < 100;
        activities.extend(ids);
        if last {
            break;
        }
    }
    w.ask(
        conn,
        "lists",
        "feed.summary",
        json!({ "nowWallSeconds": now }),
    );
    w.ask(conn, "lists", "feed.sparklines", json!({ "days": 90 }));
    w.ask(conn, "lists", "feed.filterBounds", no_ask.clone());

    for id in &activities {
        let one = json!({ "id": id });
        for method in [
            "activity.summary",
            "activity.preview",
            "activity.detail",
            "activity.record",
            "activity.intervals",
            "activity.sections",
            "geo.activityOverlay",
        ] {
            w.ask(conn, "activity figures", method, one.clone());
        }
        w.ask(
            conn,
            "activity series",
            "activity.streams",
            json!({ "id": id, "types": STREAM_TYPES }),
        );
        w.ask(
            conn,
            "activity series packed",
            "activity.streams",
            json!({ "id": id, "types": STREAM_TYPES, "packed": true }),
        );
        w.ask(conn, "activity series", "geo.track", one.clone());
    }

    let (mut routes, mut sections): (Vec<String>, Vec<String>) = (Vec::new(), Vec::new());
    for offset in (0..).step_by(100) {
        let screen = w.ask(
            conn,
            "lists",
            "routes.screen",
            json!({
                "groupLimit": 100, "groupOffset": offset, "sectionLimit": 100, "sectionOffset": offset,
                "minGroupActivityCount": 0, "groupSort": "activities", "groupDescending": null,
                "groupSearch": "", "sectionSort": "visits", "sectionDescending": null,
                "sectionSearch": "",
                "sectionFilters": {
                    "hideCustom": false, "hideAuto": false, "hideDisabled": false,
                    "hideUnaccepted": false, "onlyUnaccepted": false,
                    "recentRecordDays": 0, "recentRecordMinOutings": 0
                },
                "groupSportType": null, "sectionSportType": null, "userLat": 0.0, "userLng": 0.0
            }),
        );
        let groups = ids_of(&screen["groups"], &["groupId", "id"]);
        let listed = ids_of(&screen["sections"], &["id"]);
        if std::env::var("VELOQ_TRACE").is_ok() {
            println!(
                "trace: groupCount {} sectionCount {} groups {} sections {}",
                screen["groupCount"],
                screen["sectionCount"],
                groups.len(),
                listed.len()
            );
        }
        let last = groups.len() < 100 && listed.len() < 100;
        routes.extend(groups);
        sections.extend(listed);
        if last {
            break;
        }
    }
    for id in &routes {
        w.ask(conn, "route", "route.detail", json!({ "id": id }));
        w.ask(
            conn,
            "route",
            "route.attempts",
            json!({ "id": id, "currentActivityId": null, "sportTypeFilter": null }),
        );
        for method in ["geo.route", "geo.routeLatest", "geo.routeAttempts"] {
            w.ask(conn, "route", method, json!({ "groupId": id }));
        }
    }
    for id in &sections {
        w.ask(conn, "section", "section.detail", json!({ "id": id }));
        w.ask(conn, "section", "section.history", json!({ "id": id }));
        w.ask(
            conn,
            "section",
            "section.standing",
            json!({
                "id": id, "timeRangeDays": 0, "timeRangeEnd": null,
                "sportFilter": null, "recentLimit": null
            }),
        );
        w.ask(
            conn,
            "section",
            "section.performance",
            json!({
                "id": id, "timeRangeDays": 0, "timeRangeEnd": null,
                "sportFilter": null, "highlightActivityId": null
            }),
        );
        w.ask(
            conn,
            "section",
            "geo.section",
            json!({ "sectionId": id, "maxPoints": 0, "packed": false }),
        );
        w.ask(
            conn,
            "section",
            "geo.sectionPasses",
            json!({ "sectionId": id }),
        );
    }

    w.ask(conn, "map", "geo.routeLines", no_ask.clone());
    w.ask(conn, "map", "geo.sections", no_ask.clone());
    w.ask(
        conn,
        "map",
        "map.screen",
        json!({
            "startDate": 0, "endDate": now, "sportTypes": [], "distanceBand": "all",
            "isMetric": true, "nameNeedle": ""
        }),
    );

    let window = json!({ "startTs": now - 365 * day, "endTs": now });
    w.ask(conn, "fitness", "fitness.loads", window.clone());
    w.ask(
        conn,
        "fitness",
        "fitness.zones",
        json!({ "sportType": "Ride", "zoneType": "power", "startTs": now - 365 * day, "endTs": now }),
    );
    w.ask(
        conn,
        "fitness",
        "fitness.powerCurve",
        json!({ "sport": "Ride", "days": 365, "endTs": null }),
    );
    w.ask(
        conn,
        "fitness",
        "fitness.bestEfforts",
        json!({ "days": 365, "endTs": null }),
    );
    w.ask(
        conn,
        "fitness",
        "strength.screen",
        json!({ "nowWallSeconds": now, "periodDays": 28 }),
    );
    w.ask(conn, "fitness", "detection.settings", no_ask.clone());
    w.ask(conn, "fitness", "settings.profile", no_ask.clone());
    w.ask(conn, "fitness", "settings.preferences", no_ask.clone());
    w.ask(conn, "fitness", "settings.thresholds", no_ask);
    w
}

fn epoch(local: &str) -> i64 {
    chrono::NaiveDateTime::parse_from_str(local, "%Y-%m-%dT%H:%M:%S")
        .map(|at| at.and_utc().timestamp())
        .unwrap_or(0)
}

fn metrics_of(body: &Value) -> ActivityMetrics {
    let whole = |name: &str| body[name].as_f64().map(|v| v as u32).unwrap_or(0);
    let small = |name: &str| body[name].as_f64().map(|v| v as u16);
    ActivityMetrics {
        activity_id: body["id"].as_str().unwrap_or_default().to_string(),
        name: body["name"].as_str().unwrap_or_default().to_string(),
        date: epoch(body["start_date_local"].as_str().unwrap_or_default()),
        distance: body["distance"].as_f64().unwrap_or(0.0),
        moving_time: whole("moving_time"),
        elapsed_time: whole("elapsed_time"),
        elevation_gain: body["total_elevation_gain"].as_f64().unwrap_or(0.0),
        avg_hr: small("average_heartrate"),
        avg_power: small("icu_average_watts"),
        sport_type: body["type"].as_str().unwrap_or("Other").to_string(),
        training_load: body["icu_training_load"].as_f64(),
        ftp: small("icu_ftp"),
        ..Default::default()
    }
}

/// The track a stream body carries, in the index the engine addresses its
/// other series by: the points `parse_streams` keeps, with their altitudes.
fn track_of(series: &[StreamDto]) -> Option<Vec<GpsPoint>> {
    let parsed = veloqrs::net::types::parse_streams(series.to_vec());
    let points: Vec<GpsPoint> = parsed
        .latlng
        .iter()
        .enumerate()
        .map(|(at, [lat, lng])| {
            let mut point = GpsPoint::new(*lat, *lng);
            point.elevation = parsed.altitude.get(at).copied().filter(|v| v.is_finite());
            point
        })
        .collect();
    (points.len() > 1).then_some(points)
}

/// The field paths at which two answers differ, array places left out.
fn moved_paths(old: &Value, new: &Value, at: &str, out: &mut Vec<String>) {
    match (old, new) {
        (Value::Object(a), Value::Object(b)) => {
            for (name, value) in b {
                let path = format!("{at}.{name}");
                match a.get(name) {
                    Some(earlier) => moved_paths(earlier, value, &path, out),
                    None => out.push(path),
                }
            }
        }
        (Value::Array(a), Value::Array(b)) => {
            if a.len() != b.len() {
                out.push(format!("{at}[] (length)"));
            }
            for (earlier, value) in a.iter().zip(b) {
                moved_paths(earlier, value, &format!("{at}[]"), out);
            }
        }
        _ if old != new => out.push(at.to_string()),
        _ => {}
    }
}

struct Source {
    tracks: HashMap<String, Vec<GpsPoint>>,
    streams_dir: Option<String>,
}

/// Store a run of activities as a sync leaves them, then detect and group.
fn store(engine: &mut PersistentEngine, source: &Source, bodies: &[Value]) -> (usize, usize) {
    let census: Vec<ActivityCensusEntry> = bodies
        .iter()
        .map(|body| ActivityCensusEntry {
            id: body["id"].as_str().unwrap_or_default().to_string(),
            start_date_local: body["start_date_local"].as_str().map(str::to_owned),
            created: body["created"].as_str().map(str::to_owned),
            icu_sync_date: body["icu_sync_date"].as_str().map(str::to_owned),
            has_latlng: body["stream_types"]
                .as_array()
                .is_some_and(|kinds| kinds.iter().any(|kind| kind == "latlng")),
            has_series: true,
        })
        .collect();
    engine
        .record_activity_census(ATHLETE, &census)
        .expect("census");
    let (mut with_track, mut with_series) = (0, 0);
    for body in bodies {
        let metrics = metrics_of(body);
        let id = metrics.activity_id.clone();
        let series = source
            .streams_dir
            .as_ref()
            .and_then(|dir| std::fs::read(format!("{dir}/{id}.json")).ok())
            .and_then(|raw| serde_json::from_slice::<Vec<StreamDto>>(&raw).ok());
        // A downloaded body carries its own coordinates, in the index its
        // other series are addressed by.
        let own_track = series.as_ref().and_then(|series| track_of(series));
        let has_track = if let Some(track) = own_track.as_ref().or(source.tracks.get(&id)) {
            engine
                .add_activity(id.clone(), track.clone(), metrics.sport_type.clone())
                .expect("add_activity");
            with_track += 1;
            true
        } else {
            false
        };
        engine
            .store_synced_activity_bodies(
                ATHLETE,
                &[(id.clone(), metrics.date, body.to_string())],
                std::slice::from_ref(&id),
                vec![metrics],
            )
            .expect("store body");
        if let Some(series) = series {
            let stored = if has_track && own_track.is_some() {
                engine.store_activity_streams(&id, &series)
            } else if has_track {
                // The corpus track is in another index than the body's series.
                Ok(())
            } else {
                engine.store_trackless_streams(&id, &series)
            };
            if stored.is_ok() {
                with_series += 1;
            }
        }
    }
    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let WorkerPoll::Ready((sections, processed)) = main else {
        panic!("detection did not finish");
    };
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("processed");
    let _ = engine.get_groups().len();
    (with_track, with_series)
}

fn mb(bytes: usize) -> f64 {
    bytes as f64 / 1_048_576.0
}

fn main() {
    let mut args = std::env::args().skip(1);
    let (mut week, mut take) = (7usize, usize::MAX);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--week" => week = args.next().and_then(|n| n.parse().ok()).unwrap_or(week),
            "--take" => take = args.next().and_then(|n| n.parse().ok()).unwrap_or(take),
            _ => {}
        }
    }
    let list = std::env::var("VELOQ_ACTIVITIES").expect("VELOQ_ACTIVITIES names the activity list");
    let mut bodies: Vec<Value> =
        serde_json::from_slice(&std::fs::read(list).expect("read the list")).expect("list json");
    bodies.sort_by_key(|body| epoch(body["start_date_local"].as_str().unwrap_or_default()));
    if bodies.len() > take {
        bodies.drain(..bodies.len() - take);
    }
    let (tracks, _, _) = corpus::load_tracks(CORPUS, 1);
    let source = Source {
        tracks: tracks.into_iter().collect(),
        streams_dir: std::env::var("VELOQ_STREAMS").ok(),
    };
    let (before, after) = bodies.split_at(bodies.len() - week.min(bodies.len()));
    let now = epoch(
        bodies
            .last()
            .and_then(|b| b["start_date_local"].as_str())
            .unwrap_or_default(),
    ) + 86_400;

    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("library.db");
    let path = path.to_str().unwrap();
    // One engine for the whole run: the second detection reads the first's catalogue as its prior.
    let mut engine = PersistentEngine::new(path).expect("engine");
    let at = Instant::now();
    let (with_track, with_series) = store(&mut engine, &source, before);
    println!(
        "library: {} activities, {with_track} with a track, {with_series} with downloaded series; stored and detected in {:.1} s",
        before.len(),
        at.elapsed().as_secs_f64()
    );
    let conn = Connection::open(path).expect("open");
    let first = walk(&conn, now);
    let file = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    println!("database file: {:.1} MB", mb(file as usize));
    report("the whole copy", &first, None);

    let at = Instant::now();
    let (with_track, with_series) = store(&mut engine, &source, after);
    println!(
        "\nthe week: {} activities, {with_track} with a track, {with_series} with downloaded series; stored and detected in {:.1} s",
        after.len(),
        at.elapsed().as_secs_f64()
    );
    let second = walk(&conn, now);
    report("after the week", &second, Some(&first));
    for (method, error) in &second.refused {
        println!("refused: {method}: {error}");
    }
}

#[derive(Default)]
struct Row {
    entries: usize,
    bytes: usize,
    wire: usize,
    time: Duration,
    fresh: usize,
    moved: usize,
    gone: usize,
    owed_wire: usize,
    owed_time: Duration,
}

fn report(title: &str, walk: &Walk, earlier: Option<&Walk>) {
    let mut rows: BTreeMap<&str, Row> = BTreeMap::new();
    for (key, held) in &walk.held {
        let row = rows.entry(held.class).or_default();
        row.entries += 1;
        row.bytes += held.bytes;
        row.wire += held.wire;
        row.time += held.time;
        if let Some(earlier) = earlier {
            let owed = match earlier.held.get(key) {
                None => {
                    row.fresh += 1;
                    true
                }
                Some(old) if old.digest != held.digest => {
                    row.moved += 1;
                    true
                }
                Some(_) => false,
            };
            if owed {
                row.owed_wire += held.wire;
                row.owed_time += held.time;
            }
        }
    }
    if let Some(earlier) = earlier {
        for (key, old) in &earlier.held {
            if !walk.held.contains_key(key) {
                rows.entry(old.class).or_default().gone += 1;
            }
        }
    }
    println!("\n{title}");
    println!(
        "{:<18} {:>8} {:>10} {:>10} {:>10}{}",
        "class",
        "answers",
        "raw MB",
        "wire MB",
        "engine s",
        if earlier.is_some() {
            "      new    moved     gone   owed wire MB   owed engine s"
        } else {
            ""
        }
    );
    let mut total = Row::default();
    for (class, row) in &rows {
        line(class, row, earlier.is_some());
        total.entries += row.entries;
        total.bytes += row.bytes;
        total.wire += row.wire;
        total.time += row.time;
        total.fresh += row.fresh;
        total.moved += row.moved;
        total.gone += row.gone;
        total.owed_wire += row.owed_wire;
        total.owed_time += row.owed_time;
    }
    line("total", &total, earlier.is_some());

    let mut methods: BTreeMap<&str, (usize, usize, usize, usize, usize)> = BTreeMap::new();
    for (key, held) in &walk.held {
        let method = key.split(' ').next().unwrap_or_default();
        let row = methods.entry(method).or_default();
        row.0 += 1;
        row.1 += held.wire;
        row.2 += held.time.as_micros() as usize;
        if let Some(earlier) = earlier {
            match earlier.held.get(key) {
                None => row.3 += 1,
                Some(old) if old.digest != held.digest => row.4 += 1,
                Some(_) => {}
            }
        }
    }
    if let Some(earlier) = earlier {
        let mut paths: BTreeMap<&str, BTreeMap<String, usize>> = BTreeMap::new();
        for (key, held) in &walk.held {
            let (Some(new), Some(old)) = (
                held.text.as_ref(),
                earlier.held.get(key).and_then(|old| old.text.as_ref()),
            ) else {
                continue;
            };
            if new == old {
                continue;
            }
            let (Ok(old), Ok(new)) = (
                serde_json::from_str::<Value>(old),
                serde_json::from_str::<Value>(new),
            ) else {
                continue;
            };
            let mut moved = Vec::new();
            moved_paths(&old, &new, "", &mut moved);
            moved.sort();
            moved.dedup();
            let method = key.split(' ').next().unwrap_or_default();
            let method = NAMED.iter().find(|name| **name == method).unwrap_or(&"");
            for path in moved {
                *paths.entry(method).or_default().entry(path).or_default() += 1;
            }
        }
        let (mut answers, mut wire, mut time) = (0usize, 0usize, Duration::ZERO);
        for (key, held) in &walk.held {
            if earlier.held.get(key).is_none_or(|old| old.own != held.own) {
                answers += 1;
                wire += held.wire;
                time += held.time;
            }
        }
        println!(
            "owed with the library-wide figures left out of the per-item answers: {answers} answers, {:.3} MB on the wire, {:.3} s of engine time",
            mb(wire),
            time.as_secs_f64()
        );
        println!("fields that moved, by answers they moved in");
        for (method, fields) in &paths {
            let mut fields: Vec<(&String, &usize)> = fields.iter().collect();
            fields.sort_by(|a, b| b.1.cmp(a.1));
            for (path, count) in fields.into_iter().take(8) {
                println!("  {method:<20} {count:>6}  {path}");
            }
        }
    }
    // The series of an activity that holds none answer in a few hundred bytes,
    // so the ones that hold some are told apart by size.
    let mut series: Vec<usize> = walk
        .held
        .iter()
        .filter(|(key, held)| {
            key.starts_with("activity.streams ")
                && !key.contains("\"packed\":true")
                && held.bytes > GZIP_OVER
        })
        .map(|(_, held)| held.wire)
        .collect();
    series.sort_unstable();
    let packed: usize = walk
        .held
        .iter()
        .filter(|(key, held)| key.contains("\"packed\":true") && held.bytes > 0)
        .map(|(_, held)| held.wire)
        .sum();
    println!(
        "activity.streams asked packed: {:.1} KB on the wire in all, against {:.1} KB as floats",
        packed as f64 / 1024.0,
        series.iter().sum::<usize>() as f64 / 1024.0
    );
    if !series.is_empty() {
        println!(
            "activity.streams holding series: {} answers, {:.1} KB on the wire in all, median {:.1} KB, largest {:.1} KB",
            series.len(),
            series.iter().sum::<usize>() as f64 / 1024.0,
            series[series.len() / 2] as f64 / 1024.0,
            series[series.len() - 1] as f64 / 1024.0
        );
    }
    println!(
        "{:<24} {:>8} {:>12} {:>12} {:>8} {:>8}",
        "method", "answers", "wire KB", "engine ms", "new", "moved"
    );
    for (method, (count, wire, micros, fresh, moved)) in &methods {
        println!(
            "{method:<24} {count:>8} {:>12.1} {:>12.1} {fresh:>8} {moved:>8}",
            *wire as f64 / 1024.0,
            *micros as f64 / 1000.0
        );
    }
}

fn line(class: &str, row: &Row, delta: bool) {
    print!(
        "{class:<18} {:>8} {:>10.2} {:>10.2} {:>10.2}",
        row.entries,
        mb(row.bytes),
        mb(row.wire),
        row.time.as_secs_f64()
    );
    if delta {
        print!(
            " {:>8} {:>8} {:>8} {:>14.3} {:>15.3}",
            row.fresh,
            row.moved,
            row.gone,
            mb(row.owed_wire),
            row.owed_time.as_secs_f64()
        );
    }
    println!();
}
