//! How one person's section catalogue spreads over visits, length and area.
//!
//! A catalogue of unnamed sections is told apart by what each row shows beside
//! its handle. This prints, per GeoLife person, how many sections there are and
//! how the cues a list can show divide them: how few carry most of the visits,
//! how many sit in one area, and how many are within 100 m of another's length.
//!
//! Copied into a tracematch checkout's `examples/` by `run.sh` beside it.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use tracematch::{DetectInput, FrequentSection, GpsPoint, SectionConfig, Tunables, detect_batch};

#[path = "common/geolife.rs"]
mod geolife;
use geolife::GeoTrajectory;

fn user_of(id: &str) -> &str {
    id.split_once('_').map(|(u, _)| u).unwrap_or(id)
}

fn detect(trips: &[GeoTrajectory]) -> Vec<FrequentSection> {
    let tracks: Vec<(String, Vec<GpsPoint>)> = trips
        .iter()
        .map(|t| (t.id.clone(), t.points.clone()))
        .collect();
    let sports: HashMap<String, String> = trips
        .iter()
        .map(|t| (t.id.clone(), t.sport.clone()))
        .collect();
    let seconds: Vec<&[f64]> = trips.iter().map(|t| t.seconds.as_slice()).collect();
    detect_batch(
        &DetectInput::new(&tracks, &sports).with_seconds(&seconds),
        &SectionConfig::default(),
        &Tunables::DEFAULT,
    )
    .sections
}

/// The grid cell a section's midpoint falls in, `km` on a side.
fn cell(s: &FrequentSection, km: f64) -> (i64, i64) {
    let p = &s.polyline[s.polyline.len() / 2];
    let lat_step = km / 111.0;
    let lng_step = km / (111.0 * p.latitude.to_radians().cos().max(0.1));
    (
        (p.latitude / lat_step).floor() as i64,
        (p.longitude / lng_step).floor() as i64,
    )
}

fn main() {
    let root = std::env::var("LAB_GEOLIFE_DIR")
        .map(PathBuf::from)
        .expect("LAB_GEOLIFE_DIR must point at the GeoLife Data directory");
    let min_trips: usize = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(20);
    let (trajectories, _) = geolife::load_geolife(&root, usize::MAX, usize::MAX);
    let mut people: BTreeMap<String, Vec<GeoTrajectory>> = BTreeMap::new();
    for t in trajectories {
        people.entry(user_of(&t.id).to_string()).or_default().push(t);
    }
    println!(
        "| Person | Trips | Sections | Visits 10+ | Visits 3 or fewer | Sections holding half the visits | 2 km cells | Most in one cell | Within 100 m of another's length |"
    );
    println!("|---|--:|--:|--:|--:|--:|--:|--:|--:|");
    let mut all = 0usize;
    let mut counts: Vec<usize> = Vec::new();
    for (user, mut trips) in people {
        if trips.len() < min_trips {
            continue;
        }
        trips.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
        let sections = detect(&trips);
        let n = sections.len();
        all += n;
        counts.push(n);
        if n == 0 {
            println!("| {user} | {} | 0 | | | | | | |", trips.len());
            continue;
        }
        let mut visits: Vec<u32> = sections.iter().map(|s| s.visit_count).collect();
        visits.sort_unstable_by(|a, b| b.cmp(a));
        let total: u64 = visits.iter().map(|v| u64::from(*v)).sum();
        let mut run = 0u64;
        let half = visits
            .iter()
            .position(|v| {
                run += u64::from(*v);
                run * 2 >= total
            })
            .map_or(n, |i| i + 1);
        let mut cells: HashMap<(i64, i64), usize> = HashMap::new();
        for s in &sections {
            *cells.entry(cell(s, 2.0)).or_default() += 1;
        }
        let mut lens: Vec<f64> = sections.iter().map(|s| s.distance_meters).collect();
        lens.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let close = (0..n)
            .filter(|&i| {
                (i > 0 && lens[i] - lens[i - 1] <= 100.0)
                    || (i + 1 < n && lens[i + 1] - lens[i] <= 100.0)
            })
            .count();
        println!(
            "| {user} | {} | {n} | {} | {} | {half} | {} | {} | {close} |",
            trips.len(),
            visits.iter().filter(|v| **v >= 10).count(),
            visits.iter().filter(|v| **v <= 3).count(),
            cells.len(),
            cells.values().max().copied().unwrap_or(0),
        );
    }
    counts.sort_unstable();
    println!(
        "\n{} people, {all} sections, median {} a person, most {}",
        counts.len(),
        counts.get(counts.len() / 2).copied().unwrap_or(0),
        counts.last().copied().unwrap_or(0)
    );
}
