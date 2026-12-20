//! Fold a corpus cold and write one line per section pass with its time, for
//! `score.py`. A scratch measurement copied into a tracematch tree's `tests/`
//! by `run.sh`, not a gate.
//!
//! A pass's time is the track's own seconds at the portion's end index minus
//! those at its start. Untimed tracks write no line.
//!
//! Run: `PROBE_CORPUS=full|geolife PROBE_OUT=<file> cargo test --release \
//!       --features real-corpus,public-corpus --test section_pass_times -- --nocapture`
#![cfg(all(feature = "real-corpus", feature = "public-corpus"))]

mod bitwise;
mod corpus;
#[path = "../examples/common/geolife.rs"]
mod geolife;

use bitwise::Corpus;
use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use tracematch::{SectionConfig, SectionEvidenceCache};

const GEOLIFE_MIN_ACTIVITIES: usize = 40;

/// The local corpus, each track under the sport its metadata names, so the
/// fold groups by sport as the app does.
fn full() -> Vec<(String, Corpus, HashMap<String, String>)> {
    let (tracks, starts, seconds) = corpus::load_tracks("fullcorpus", 1000);
    let meta: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(corpus::dir("fullcorpus").join("_meta.json")).unwrap(),
    )
    .unwrap();
    let field = |id: &str, key: &str| {
        meta.get(id)
            .and_then(|m| m.get(key))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    let sports = tracks
        .iter()
        .map(|(id, _)| (id.clone(), field(id, "type")))
        .collect();
    let when = tracks
        .iter()
        .map(|(id, _)| (id.clone(), field(id, "date")))
        .collect();
    vec![(
        "full".to_string(),
        Corpus {
            tracks,
            sports,
            starts,
            seconds,
        },
        when,
    )]
}

fn geolife_people() -> Vec<(String, Corpus, HashMap<String, String>)> {
    let dir =
        std::env::var("LAB_GEOLIFE_DIR").expect("LAB_GEOLIFE_DIR names the GeoLife Data directory");
    let (trajectories, _) = geolife::load_geolife(std::path::Path::new(&dir), 200, 120);
    let mut by_user: BTreeMap<String, Vec<geolife::GeoTrajectory>> = BTreeMap::new();
    for t in trajectories {
        let user = t
            .id
            .split_once('_')
            .map(|(u, _)| u)
            .unwrap_or(&t.id)
            .to_string();
        by_user.entry(user).or_default().push(t);
    }
    let mut out = Vec::new();
    for (user, mut mine) in by_user {
        if mine.len() < GEOLIFE_MIN_ACTIVITIES {
            continue;
        }
        mine.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
        let sports = mine
            .iter()
            .map(|t| (t.id.clone(), t.sport.clone()))
            .collect();
        // The file stem is the start instant, so date then id orders a day.
        let when = mine
            .iter()
            .map(|t| (t.id.clone(), format!("{}T{}", t.date, t.id)))
            .collect();
        let seconds = mine
            .iter()
            .filter(|t| t.seconds.len() == t.points.len())
            .map(|t| (t.id.clone(), t.seconds.clone()))
            .collect();
        let tracks = mine.into_iter().map(|t| (t.id, t.points)).collect();
        out.push((
            format!("geolife-{user}"),
            Corpus {
                tracks,
                sports,
                starts: HashMap::new(),
                seconds,
            },
            when,
        ));
    }
    out
}

#[test]
fn probe() {
    let out = std::env::var("PROBE_OUT").expect("PROBE_OUT names the output file");
    let which = std::env::var("PROBE_CORPUS").unwrap_or_else(|_| "full".to_string());
    let corpora = if which == "geolife" {
        geolife_people()
    } else {
        full()
    };
    let mut f = std::io::BufWriter::new(std::fs::File::create(&out).unwrap());
    for (name, c, when) in &corpora {
        let ids: Vec<&str> = c.tracks.iter().map(|(id, _)| id.as_str()).collect();
        let sections = bitwise::fold(
            &mut SectionEvidenceCache::new(),
            &[],
            &c.tracks,
            &ids,
            c,
            &SectionConfig::default(),
        );
        let mut passes = 0usize;
        for s in &sections {
            for p in &s.activity_portions {
                let Some(secs) = c.seconds.get(&p.activity_id) else {
                    continue;
                };
                let (a, b) = (p.start_index as usize, p.end_index as usize);
                if b <= a || a >= secs.len() {
                    continue;
                }
                let lap = secs[b.min(secs.len() - 1)] - secs[a];
                passes += 1;
                writeln!(
                    f,
                    "{}",
                    serde_json::json!({
                        "person": name, "section": s.id, "sport": s.sport_type,
                        "section_m": s.distance_meters, "activity": p.activity_id,
                        "when": when.get(&p.activity_id), "start_index": p.start_index,
                        "direction": format!("{:?}", p.direction), "pass_m": p.distance_meters,
                        "secs": lap,
                    })
                )
                .unwrap();
            }
        }
        println!(
            "FOLD {name} activities {} sections {} timed passes {passes}",
            c.tracks.len(),
            sections.len()
        );
    }
}
