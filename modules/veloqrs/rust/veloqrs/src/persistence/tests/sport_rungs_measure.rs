//! How far each sport's activities get up the notification ladder on a real
//! library: stored, grouped into a route, in a bucket that has a rival,
//! matched to a section, and the rung the pooled ladder answers with.
//!
//! Reads one JSON file per activity from the directory `VELOQ_MEASURE_TRACKS`
//! names: `id`, `sport`, `start`, `distance`, `moving_time`, and the `lat`,
//! `lng` and `time` series as upstream serves them, nulls included.
//! `VELOQ_MEASURE_SINCE`, a Unix time, adds a row for the walks and hikes
//! started on or after it. Prints
//! counts by sport and asserts nothing. Nothing here prints a coordinate or
//! an activity id.
//!
//!     VELOQ_MEASURE_TRACKS=/path cargo test -p veloqrs --release --lib \
//!         sport_rungs -- --nocapture --ignored

use std::collections::{BTreeMap, HashMap};

use tracematch::GpsPoint;

use super::PersistentEngine;
use crate::notifications::{Highlight, resolve_highlight_pooled};
use crate::persistence::WorkerPoll;

struct Outing {
    id: String,
    sport: String,
    start: i64,
    distance: f64,
    moving_time: u32,
    points: Vec<GpsPoint>,
    seconds: Vec<u32>,
}

fn load(dir: &std::path::Path) -> Vec<Outing> {
    let mut outings: Vec<Outing> = std::fs::read_dir(dir)
        .expect("the tracks directory")
        .flatten()
        .filter_map(|entry| {
            let body = std::fs::read_to_string(entry.path()).ok()?;
            let v: serde_json::Value = serde_json::from_str(&body).ok()?;
            let lat = v["lat"].as_array()?;
            let lng = v["lng"].as_array()?;
            let time = v["time"].as_array()?;
            let mut points = Vec::new();
            let mut seconds = Vec::new();
            for (i, (la, ln)) in lat.iter().zip(lng).enumerate() {
                let (Some(la), Some(ln)) = (la.as_f64(), ln.as_f64()) else {
                    continue;
                };
                points.push(GpsPoint::new(la, ln));
                seconds.push(time.get(i).and_then(|t| t.as_f64()).unwrap_or(0.0) as u32);
            }
            Some(Outing {
                id: v["id"].as_str()?.to_string(),
                sport: v["sport"].as_str()?.to_string(),
                start: v["start"].as_i64()?,
                distance: v["distance"].as_f64().unwrap_or(0.0),
                moving_time: v["moving_time"].as_f64().unwrap_or(0.0) as u32,
                points,
                seconds,
            })
        })
        .collect();
    outings.sort_by(|a, b| a.start.cmp(&b.start).then(a.id.cmp(&b.id)));
    outings
}

#[derive(Default)]
struct Tally {
    stored: u32,
    under_min_route_distance: u32,
    same_start: u32,
    same_start_within_half: u32,
    same_start_within_quarter: u32,
    grouped: u32,
    partial_match: u32,
    outside_band: u32,
    alone_in_bucket: u32,
    with_rival: u32,
    route_record_on_arrival: u32,
    faster_than_usual: u32,
    on_a_section: u32,
    section_with_rival: u32,
    section_record_on_arrival: u32,
    rung_now: BTreeMap<&'static str, u32>,
}

fn rung(h: &Highlight) -> &'static str {
    match h {
        Highlight::None => "none",
        Highlight::RoutePr { .. } => "route_pr",
        Highlight::RoutePrUnnamed { .. } => "route_pr_unnamed",
        Highlight::SectionPr { .. } => "section_pr",
        Highlight::SectionPrMany { .. } => "section_pr_many",
        Highlight::FasterOnRoute { .. } => "faster_on_route",
        _ => "other",
    }
}

/// One library built under `tweak`, and its table.
fn measure(label: &str, outings: &[Outing], full: bool, tweak: impl Fn(&mut PersistentEngine)) {
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("library.db");
    let db_path = db.to_str().unwrap();
    crate::persistence::read_pool::bind(db_path);
    let mut engine = PersistentEngine::new(db_path).unwrap();
    tweak(&mut engine);

    for o in outings {
        engine
            .add_activity(o.id.clone(), o.points.clone(), o.sport.clone())
            .expect("add");
        engine
            .update_activity_metadata(&o.id, Some(o.start), None, None, None)
            .expect("metadata");
        engine.set_time_streams_flat(std::slice::from_ref(&o.id), &o.seconds, &[0]);
    }
    engine
        .set_activity_metrics(
            outings
                .iter()
                .map(|o| crate::ActivityMetrics {
                    activity_id: o.id.clone(),
                    name: String::new(),
                    date: o.start,
                    distance: o.distance,
                    moving_time: o.moving_time,
                    elapsed_time: o.moving_time,
                    elevation_gain: 0.0,
                    avg_hr: None,
                    avg_power: None,
                    sport_type: o.sport.clone(),
                    training_load: None,
                    ftp: None,
                    power_zone_times: None,
                    hr_zone_times: None,
                })
                .collect(),
        )
        .expect("metrics");
    engine.recompute_groups();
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

    let group_of: HashMap<&str, usize> = engine
        .groups
        .iter()
        .filter(|g| g.activity_ids.len() >= 2)
        .flat_map(|g| {
            g.activity_ids
                .iter()
                .map(|id| (id.as_str(), g.activity_ids.len()))
        })
        .collect();
    let ids: Vec<String> = outings.iter().map(|o| o.id.clone()).collect();
    let highlights: HashMap<String, crate::FfiActivityRouteHighlight> =
        crate::persistence::fitness::derivations::pooled::route_highlights(&engine.db, &ids)
            .into_iter()
            .map(|h| (h.activity_id.clone(), h))
            .collect();
    let direction: HashMap<String, String> = engine
        .db
        .prepare("SELECT activity_id, direction FROM activity_matches")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .flatten()
        .collect();
    let by_id: HashMap<&str, &Outing> = outings.iter().map(|o| (o.id.as_str(), o)).collect();

    // The counted attempts of each bucket, oldest first, as moving times.
    type Bucket<'a> = BTreeMap<(String, String, String), Vec<(&'a str, u32)>>;
    let mut buckets: Bucket<'_> = BTreeMap::new();
    for o in outings {
        let Some(h) = highlights.get(&o.id) else {
            continue;
        };
        if h.time_delta_seconds.is_none() {
            continue;
        }
        let dir = direction.get(&o.id).cloned().unwrap_or_default();
        buckets
            .entry((h.route_id.clone(), o.sport.clone(), dir))
            .or_default()
            .push((o.id.as_str(), o.moving_time));
    }
    let mut bucket_size: HashMap<&str, usize> = HashMap::new();
    let mut record_on_arrival: HashMap<&str, bool> = HashMap::new();
    for attempts in buckets.values() {
        let mut best = u32::MAX;
        for (n, (id, time)) in attempts.iter().enumerate() {
            bucket_size.insert(id, attempts.len());
            record_on_arrival.insert(id, n > 0 && *time < best);
            best = best.min(*time);
        }
    }

    let names = crate::persistence::sections::named::pooled::overlay_names(&engine.db);
    let mut tallies: BTreeMap<String, Tally> = BTreeMap::new();
    for o in outings {
        // On foot and not a run, the walks are also read by length.
        let band = match o.distance {
            d if d < 1_000.0 => "under 1 km",
            d if d < 3_000.0 => "1 to 3 km",
            _ => "3 km and over",
        };
        let since: i64 = std::env::var("VELOQ_MEASURE_SINCE")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(i64::MAX);
        let keys: Vec<String> = if crate::sport::WALKING.contains(&o.sport.as_str()) {
            let mut keys = vec![o.sport.clone(), format!("on foot, {band}")];
            if o.start >= since {
                keys.push("on foot, since the cutoff".to_string());
            }
            keys
        } else {
            vec![o.sport.clone()]
        };
        let repeat = |ratio: f64| {
            outings.iter().any(|other| {
                other.id != o.id
                    && other.sport == o.sport
                    && !other.points.is_empty()
                    && !o.points.is_empty()
                    && tracematch::geo_utils::haversine_distance(&other.points[0], &o.points[0])
                        < 250.0
                    && (other.distance - o.distance).abs() / other.distance.max(o.distance).max(1.0)
                        <= ratio
            })
        };
        let (near_25, near_50, near_any) = (repeat(0.25), repeat(0.5), repeat(1.0));
        for key in keys {
            let t = tallies.entry(key).or_default();
            t.stored += 1;
            if near_25 {
                t.same_start_within_quarter += 1;
            }
            if near_50 {
                t.same_start_within_half += 1;
            }
            if near_any {
                t.same_start += 1;
            }
            if o.distance < 500.0 {
                t.under_min_route_distance += 1;
            }
            if group_of.contains_key(o.id.as_str()) {
                t.grouped += 1;
                match highlights.get(&o.id) {
                    None => t.partial_match += 1,
                    Some(h) if h.time_delta_seconds.is_none() => t.outside_band += 1,
                    Some(h) => {
                        if bucket_size.get(o.id.as_str()).copied().unwrap_or(0) >= 2 {
                            t.with_rival += 1;
                        } else {
                            t.alone_in_bucket += 1;
                        }
                        if record_on_arrival
                            .get(o.id.as_str())
                            .copied()
                            .unwrap_or(false)
                        {
                            t.route_record_on_arrival += 1;
                        }
                        if h.trend > 0 {
                            t.faster_than_usual += 1;
                        }
                    }
                }
            }
            let on = crate::persistence::sections::queries::pooled::sections_for_activity(
                &engine.db, &o.id, &names,
            );
            if !on.is_empty() {
                t.on_a_section += 1;
            }
            let mut rival = false;
            let mut record = false;
            for section in &on {
                let perf = crate::persistence::fitness::performances::pooled::section_performances(
                    &engine.db,
                    &section.id,
                    Some(o.sport.as_str()),
                );
                let Some(mine) = perf.records.iter().find(|r| r.activity_id == o.id) else {
                    continue;
                };
                let earlier: Vec<f64> = perf
                    .records
                    .iter()
                    .filter(|r| {
                        r.activity_id != o.id
                            && by_id
                                .get(r.activity_id.as_str())
                                .is_some_and(|other| other.start < o.start)
                    })
                    .map(|r| r.best_time)
                    .collect();
                if perf.records.len() >= 2 {
                    rival = true;
                }
                if !earlier.is_empty() && earlier.iter().all(|e| mine.best_time < *e) {
                    record = true;
                }
            }
            if rival {
                t.section_with_rival += 1;
            }
            if record {
                t.section_record_on_arrival += 1;
            }
            *t.rung_now
                .entry(rung(&resolve_highlight_pooled(
                    &engine.db,
                    &o.id,
                    &crate::notifications::preferences::NotificationGate::from(
                        crate::notifications::preferences::NotificationTypes {
                            section_pr: true,
                            fitness_milestone: false,
                            ..Default::default()
                        },
                    ),
                )))
                .or_default() += 1;
        }
    }

    if !full {
        for (sport, t) in &tallies {
            if ["Walk", "Hike", "Run", "Ride", "OpenWaterSwim"].contains(&sport.as_str()) {
                println!(
                    "{label:<38}{sport:<14} grouped {:>3} rival {:>3} rPR {:>3} faster {:>3} section {:>3} s.rival {:>3} sPR {:>3}",
                    t.grouped,
                    t.with_rival,
                    t.route_record_on_arrival,
                    t.faster_than_usual,
                    t.on_a_section,
                    t.section_with_rival,
                    t.section_record_on_arrival,
                );
            }
        }
        return;
    }
    println!("{label}");
    println!(
        "library: {} tracks, {} route groups of two or more, {} sections",
        outings.len(),
        engine
            .groups
            .iter()
            .filter(|g| g.activity_ids.len() >= 2)
            .count(),
        engine
            .db
            .query_row("SELECT COUNT(*) FROM sections", [], |r| r.get::<_, i64>(0))
            .unwrap(),
    );
    println!(
        "{:<24}{:>7}{:>7}{:>7}{:>7}{:>7}{:>8}{:>8}{:>7}{:>7}{:>7}{:>7}{:>7}{:>8}{:>8}{:>8}",
        "sport",
        "stored",
        "<500m",
        "start",
        "st50",
        "st25",
        "grouped",
        "partial",
        "band",
        "alone",
        "rival",
        "rPR",
        "faster",
        "section",
        "s.rival",
        "sPR"
    );
    for (sport, t) in &tallies {
        println!(
            "{:<24}{:>7}{:>7}{:>7}{:>7}{:>7}{:>8}{:>8}{:>7}{:>7}{:>7}{:>7}{:>7}{:>8}{:>8}{:>8}   {:?}",
            sport,
            t.stored,
            t.under_min_route_distance,
            t.same_start,
            t.same_start_within_half,
            t.same_start_within_quarter,
            t.grouped,
            t.partial_match,
            t.outside_band,
            t.alone_in_bucket,
            t.with_rival,
            t.route_record_on_arrival,
            t.faster_than_usual,
            t.on_a_section,
            t.section_with_rival,
            t.section_record_on_arrival,
            t.rung_now,
        );
    }
}

#[test]
#[ignore = "measurement: reads a library from disk and asserts nothing"]
fn sport_rungs_on_a_real_library() {
    let Ok(dir) = std::env::var("VELOQ_MEASURE_TRACKS") else {
        println!("VELOQ_MEASURE_TRACKS is not set");
        return;
    };
    let _serial = crate::test_globals::serial_global_state();
    let outings = load(std::path::Path::new(&dir));
    measure("shipped settings", &outings, true, |_| {});
    measure("shipped settings", &outings, false, |_| {});
    measure("route floor 200 m", &outings, false, |e| {
        e.match_config.min_route_distance = 200.0;
    });
    measure("length within 50 %", &outings, false, |e| {
        e.match_config.max_distance_diff_ratio = 0.5;
    });
    measure("match 40 %", &outings, false, |e| {
        e.match_config.min_match_percentage = 40.0;
    });
    measure("endpoints 100 m", &outings, false, |e| {
        e.match_config.endpoint_threshold = 100.0;
    });
    measure(
        "floor 200 m, length 50 %, match 40 %",
        &outings,
        false,
        |e| {
            e.match_config.min_route_distance = 200.0;
            e.match_config.max_distance_diff_ratio = 0.5;
            e.match_config.min_match_percentage = 40.0;
        },
    );
    measure("section proximity 100 m", &outings, false, |e| {
        e.section_config.proximity_threshold = 100.0;
    });
    measure("sections per sport", &outings, false, |e| {
        e.section_config.pool_sports = false;
    });
}
