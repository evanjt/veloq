//! Builds a library from fetched activity series and wellness rows, runs a
//! cold section detect, and dumps each section's chart points and the
//! engine's wellness correlations as JSON lines, for a date-controlled
//! comparison computed outside the engine.
//!
//! The input directory is what `scripts/measure/fetch-section-wellness-library.py`
//! writes. The optional third argument keeps only the newest N activities of
//! the list, counted before those without positions are left out.
//!
//!     cargo run --release -p veloqrs --example section_wellness_dated_dump -- \
//!         /tmp/library /tmp/library.db [195] > points.jsonl

use std::path::Path;

use serde_json::{Value, json};
use veloqrs::persistence::WorkerPoll;
use veloqrs::persistence::wellness::WellnessRow;
use veloqrs::{FfiActivityMetrics, FfiCorrelation, GpsPoint, PersistentEngine, WholeNumber};

fn read(path: &Path) -> Value {
    serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("json")
}

/// The stored track and its clock, both in the index space of the valid
/// positions, as the sync's own mask leaves them.
fn track(streams: &Value) -> Option<(Vec<GpsPoint>, Vec<u32>)> {
    let find = |kind: &str| {
        streams
            .as_array()?
            .iter()
            .find(|s| s["type"].as_str() == Some(kind))
    };
    let latlng = find("latlng")?;
    let time = find("time")?;
    let lats = latlng["data"].as_array()?;
    let lngs = latlng["data2"].as_array()?;
    let times = time["data"].as_array()?;
    if lats.len() != lngs.len() || lats.len() != times.len() {
        return None;
    }
    let mut points = Vec::new();
    let mut clock = Vec::new();
    for i in 0..lats.len() {
        let (Some(lat), Some(lng), Some(t)) =
            (lats[i].as_f64(), lngs[i].as_f64(), times[i].as_f64())
        else {
            continue;
        };
        let point = GpsPoint::new(lat, lng);
        if point.is_valid() {
            points.push(point);
            clock.push(t.max(0.0) as u32);
        }
    }
    (points.len() >= 2).then_some((points, clock))
}

/// The local wall clock read as UTC, which is how the engine stores a start.
fn start_seconds(local: &str) -> Option<i64> {
    chrono::NaiveDateTime::parse_from_str(local, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .map(|t| t.and_utc().timestamp())
}

fn wellness_row(day: &Value) -> Option<WellnessRow> {
    let number = |key: &str| day[key].as_f64();
    let whole = |key: &str| day[key].as_i64().map(|v| v as i32);
    Some(WellnessRow {
        date: day["id"].as_str()?.to_string(),
        ctl: number("ctl"),
        atl: number("atl"),
        ramp_rate: number("rampRate"),
        hrv: number("hrv"),
        resting_hr: number("restingHR"),
        weight: number("weight"),
        sleep_secs: day["sleepSecs"].as_i64().map(WholeNumber),
        sleep_score: number("sleepScore"),
        soreness: whole("soreness"),
        fatigue: whole("fatigue"),
        stress: whole("stress"),
        mood: whole("mood"),
        motivation: whole("motivation"),
        raw: None,
    })
}

fn correlation(result: &FfiCorrelation) -> Value {
    match result {
        FfiCorrelation::TooFew { n } => json!({"state": "TooFew", "n": n}),
        FfiCorrelation::Undefined { n } => json!({"state": "Undefined", "n": n}),
        FfiCorrelation::Inconclusive { r, n, low, high } => {
            json!({"state": "Inconclusive", "r": r, "n": n, "low": low, "high": high})
        }
        FfiCorrelation::Mover { r, n, low, high } => {
            json!({"state": "Mover", "r": r, "n": n, "low": low, "high": high})
        }
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let dir = args
        .next()
        .expect("usage: <input dir> <output.db> [newest N]");
    let db = args
        .next()
        .expect("usage: <input dir> <output.db> [newest N]");
    let newest: Option<usize> = args.next().and_then(|n| n.parse().ok());
    if Path::new(&db).exists() {
        panic!("{db} exists; the library is written into a new file");
    }
    let dir = Path::new(&dir);

    let mut activities: Vec<Value> = read(&dir.join("activities.json"))
        .as_array()
        .expect("activity list")
        .clone();
    activities.sort_by(|a, b| {
        b["start_date_local"]
            .as_str()
            .cmp(&a["start_date_local"].as_str())
    });
    if let Some(n) = newest {
        activities.truncate(n);
    }

    let mut engine = PersistentEngine::new(&db).expect("open engine");
    let mut stored = 0usize;
    for chunk in activities.chunks(100) {
        let mut batch = Vec::new();
        let mut clocks = Vec::new();
        let mut metrics = Vec::new();
        for activity in chunk {
            let (Some(id), Some(sport)) = (activity["id"].as_str(), activity["type"].as_str())
            else {
                continue;
            };
            let path = dir.join("streams").join(format!("{id}.json"));
            if !path.exists() {
                continue;
            }
            let Some((points, clock)) = track(&read(&path)) else {
                continue;
            };
            let start = activity["start_date_local"]
                .as_str()
                .and_then(start_seconds);
            // The lap read dates an attempt from its metrics row.
            if let Some(date) = start {
                metrics.push(FfiActivityMetrics {
                    activity_id: id.to_string(),
                    name: String::new(),
                    date: date as f64,
                    distance: activity["distance"].as_f64().unwrap_or(0.0),
                    moving_time: activity["moving_time"].as_u64().unwrap_or(0) as u32,
                    elapsed_time: activity["elapsed_time"].as_u64().unwrap_or(0) as u32,
                    elevation_gain: activity["total_elevation_gain"].as_f64().unwrap_or(0.0),
                    avg_hr: None,
                    avg_power: None,
                    sport_type: sport.to_string(),
                    training_load: None,
                    ftp: None,
                });
            }
            batch.push((id.to_string(), points, sport.to_string()));
            clocks.push((id.to_string(), clock, start));
        }
        stored += batch.len();
        engine.add_activities_batch(batch).expect("add activities");
        engine
            .set_activity_metrics_extended(metrics)
            .expect("metrics");
        let mut ids = Vec::new();
        let mut all = Vec::new();
        let mut offsets = Vec::new();
        for (id, clock, start) in clocks {
            engine
                .update_activity_metadata(&id, start, None, None, None)
                .expect("metadata");
            offsets.push(all.len() as u32);
            all.extend(clock);
            ids.push(id);
        }
        engine.store_time_streams_flat(&ids, &all, &offsets);
    }
    let rows: Vec<WellnessRow> = read(&dir.join("wellness.json"))
        .as_array()
        .expect("wellness list")
        .iter()
        .filter_map(wellness_row)
        .collect();
    engine.upsert_wellness(&rows).expect("wellness");
    eprintln!(
        "{} activities listed, {stored} stored with a track, {} wellness days",
        activities.len(),
        rows.len()
    );

    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let WorkerPoll::Ready((sections, processed)) = main else {
        panic!("the cold detect did not finish");
    };
    eprintln!("{} sections detected", sections.len());
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("processed");
    engine.backfill_section_performance_cache();

    for (index, section) in engine.get_section_summaries().iter().enumerate() {
        for sport in &section.sport_types {
            let data = engine.section_detail_performance(&section.id, 0, Some(sport), None);
            let points: Vec<Value> = data
                .chart_data
                .points
                .iter()
                .map(|p| {
                    json!({
                        "activity": p.activity_id,
                        "date": p.activity_date,
                        "speed": p.speed,
                        "direction": p.direction,
                        "outside": p.outside_distance_band,
                    })
                })
                .collect();
            let correlations: Vec<Value> = data
                .correlations
                .iter()
                .map(|c| {
                    json!({
                        "direction": c.direction,
                        "variable": c.variable,
                        "family": c.family_size,
                        "result": correlation(&c.result),
                    })
                })
                .collect();
            println!(
                "{}",
                json!({"section": index, "sport": sport, "points": points, "correlations": correlations})
            );
        }
    }
}
