//! What the map's screen read costs once its filter names a climb.
//!
//! A climb bound makes the window read join each activity's stored body and
//! judge the climb rule over its JSON in SQL, so the read grows with the
//! library and with the size of a body. The read runs on release of a slider,
//! so its budget is the 100 ms tap-or-mount ceiling.
//!
//! The library is built from real list bodies, since the cost is in parsing
//! them: a JSON array as the activity list endpoint answers it, named by
//! `VELOQ_ACTIVITY_BODIES`. Every body is stored through the engine's own
//! write, and each activity whose body lists a `latlng` stream gets a short
//! track, so the read meets drawn and trackless rows in the library's own
//! proportion.
//!
//! Cold is the first call after the library is written, warm is the median of
//! the rest. Nothing asserts, it prints a table.
//!
//!     VELOQ_ACTIVITY_BODIES=/path/to/activities.json \
//!         cargo bench -p veloqrs --bench map_climb_filter_cost

use std::time::{Duration, Instant};

use veloqrs::{FfiMapFilter, GpsPoint, PersistentEngine};

/// Samples per figure, the handset budget table's method, so the numbers compare.
const SAMPLES: usize = 7;

/// Bodies written per transaction, the size of a sync page.
const PAGE: usize = 200;

fn bodies() -> Option<Vec<serde_json::Value>> {
    let Ok(path) = std::env::var("VELOQ_ACTIVITY_BODIES") else {
        eprintln!("skipped: no VELOQ_ACTIVITY_BODIES, so there is no library to measure");
        return None;
    };
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) => {
            eprintln!("skipped: VELOQ_ACTIVITY_BODIES={path} does not read: {e}");
            return None;
        }
    };
    match serde_json::from_str(&text) {
        Ok(serde_json::Value::Array(bodies)) => Some(bodies),
        _ => {
            eprintln!("skipped: VELOQ_ACTIVITY_BODIES={path} is not a JSON array");
            None
        }
    }
}

fn track(seed: usize) -> Vec<GpsPoint> {
    let east = 7.0 + (seed % 50) as f64 * 0.01;
    (0..60)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.001,
            longitude: east,
            elevation: None,
        })
        .collect()
}

fn median(mut xs: Vec<Duration>) -> Duration {
    xs.sort();
    xs[xs.len() / 2]
}

/// The first call, then the median of the following ones.
fn time<T>(f: impl Fn() -> T) -> (Duration, Duration, T) {
    let at = Instant::now();
    let first = f();
    let cold = at.elapsed();
    let warm = median(
        (0..SAMPLES)
            .map(|_| {
                let at = Instant::now();
                let out = f();
                let d = at.elapsed();
                std::hint::black_box(out);
                d
            })
            .collect(),
    );
    (cold, warm, first)
}

fn main() {
    let Some(bodies) = bodies() else { return };

    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");

    let mut tracks = Vec::new();
    let mut rows = Vec::new();
    let mut raw_bytes = 0;
    for (i, body) in bodies.iter().enumerate() {
        let Some(id) = body.get("id").and_then(|id| id.as_str()) else {
            continue;
        };
        let has_track = body
            .get("stream_types")
            .and_then(|types| types.as_array())
            .is_some_and(|types| types.iter().any(|t| t == "latlng"));
        if has_track {
            let sport = body.get("type").and_then(|t| t.as_str()).unwrap_or("Ride");
            tracks.push((id.to_owned(), track(i), sport.to_owned()));
        }
        let raw = body.to_string();
        raw_bytes += raw.len();
        // A day apart, newest first as the list answers it.
        rows.push((id.to_owned(), 1_790_000_000 - i as i64 * 86_400, raw));
    }
    let drawn = tracks.len();
    engine.add_activities_batch(tracks).expect("tracks");
    for page in rows.chunks(PAGE) {
        engine
            .upsert_activity_bodies_with_metrics(page)
            .expect("bodies");
    }
    println!(
        "{} activities, {drawn} with a track, {:.1} MB of bodies, {} bytes each on average",
        rows.len(),
        raw_bytes as f64 / 1e6,
        raw_bytes / rows.len().max(1),
    );

    let whole = || FfiMapFilter {
        is_metric: true,
        ..FfiMapFilter::window(i64::MIN, i64::MAX)
    };
    let cases = [
        ("no climb bound", whole()),
        (
            "climb up to 100 m",
            FfiMapFilter {
                max_climb: Some(100.0),
                ..whole()
            },
        ),
        (
            "climb from 500 m",
            FfiMapFilter {
                min_climb: Some(500.0),
                ..whole()
            },
        ),
        (
            "from 10 m per km",
            FfiMapFilter {
                min_climb_per_km: Some(10.0),
                ..whole()
            },
        ),
        (
            "both figures bound",
            FfiMapFilter {
                min_climb: Some(100.0),
                max_climb_per_km: Some(20.0),
                ..whole()
            },
        ),
    ];

    println!(
        "\nmap_screen_data over every date, median of {SAMPLES}\n  {:<22} {:>10}  {:>10}  {:>6}",
        "filter", "cold", "warm", "kept"
    );
    for (name, filter) in &cases {
        let (cold, warm, screen) = time(|| engine.map_screen_data(filter, false, false));
        println!(
            "  {name:<22} {cold:>10.2?}  {warm:>10.2?}  {:>6}",
            screen.activities.len()
        );
    }
}
