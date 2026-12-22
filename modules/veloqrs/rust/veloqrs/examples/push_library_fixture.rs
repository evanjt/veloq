//! Builds a settled library on disk from the private corpus, for measuring a
//! push against it.
//!
//! Every track but the newest `HELD` is stored with its sport, date, metrics
//! and time stream, then a cold section detect, its apply, the lap timing and
//! the route grouping run, as the app leaves a library. The held ids are
//! printed, newest first, one per line after `held:`: they are the pushes to
//! deliver, since the library has never seen them.
//!
//!     cargo run --release -p veloqrs --example push_library_fixture -- <routes.db> [HELD]

use std::collections::HashMap;

use veloqrs::persistence::WorkerPoll;
use veloqrs::{ActivityMetrics, GpsPoint, PersistentEngine};

#[path = "../../tracematch/tests/corpus/mod.rs"]
mod corpus;

const CORPUS: &str = "fullcorpus";

fn metres(a: &GpsPoint, b: &GpsPoint) -> f64 {
    let (la, lb) = (a.latitude.to_radians(), b.latitude.to_radians());
    let dlat = lb - la;
    let dlon = (b.longitude - a.longitude).to_radians();
    let h = (dlat / 2.0).sin().powi(2) + la.cos() * lb.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * 6_371_000.0 * h.sqrt().asin()
}

fn sports() -> HashMap<String, String> {
    let meta = std::fs::read_to_string(corpus::dir(CORPUS).join("_meta.json")).expect("_meta.json");
    let meta: serde_json::Value = serde_json::from_str(&meta).expect("meta json");
    meta.as_object()
        .expect("meta object")
        .iter()
        .filter_map(|(id, m)| Some((id.clone(), m.get("type")?.as_str()?.to_string())))
        .collect()
}

fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("a path for routes.db");
    let held: usize = args.next().and_then(|n| n.parse().ok()).unwrap_or(10);

    let (mut tracks, starts, seconds) = corpus::load_tracks(CORPUS, 1000);
    let sports = sports();
    tracks.retain(|(id, _)| starts.contains_key(id));
    tracks.sort_by_key(|(id, _)| starts[id]);
    let keep = tracks.len() - held;
    let points: usize = tracks[..keep].iter().map(|(_, t)| t.len()).sum();
    println!("library: {keep} activities, {points} points");

    let mut engine = PersistentEngine::new(&path).expect("engine");
    for (id, track) in &tracks[..keep] {
        let sport = sports
            .get(id)
            .cloned()
            .unwrap_or_else(|| "Ride".to_string());
        let start = starts[id];
        let distance: f64 = track.windows(2).map(|w| metres(&w[0], &w[1])).sum();
        let secs: Vec<u32> = seconds
            .get(id)
            .map(|s| s.iter().map(|v| v.round() as u32).collect())
            .unwrap_or_default();
        let elapsed = secs.last().copied().unwrap_or(0);
        engine
            .add_activity(id.clone(), track.clone(), sport.clone())
            .expect("add_activity");
        engine
            .update_activity_metadata(
                id,
                Some(start),
                None,
                Some(distance),
                Some(i64::from(elapsed)),
            )
            .expect("metadata");
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: id.clone(),
                name: id.clone(),
                date: start,
                distance,
                moving_time: elapsed,
                elapsed_time: elapsed,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: sport,
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("metrics");
        if secs.len() == track.len() {
            engine.store_time_streams_flat(std::slice::from_ref(id), &secs, &[0]);
        }
    }

    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let WorkerPoll::Ready((sections, processed)) = main else {
        panic!("the cold detect did not finish");
    };
    let count = sections.len();
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("processed");
    engine.backfill_section_performance_cache();
    let groups = engine.get_groups().len();
    println!(
        "settled: {count} sections, {groups} routes, groups dirty: {}",
        engine.groups_are_dirty()
    );
    println!("held:");
    for (id, _) in tracks[keep..].iter().rev() {
        println!("{id}");
    }
}
