//! Fold a corpus cold and write its sections and tracks for
//! `spatial.py`, and check the detector's tenets on it. A scratch
//! measurement copied into a tracematch tree's `tests/` by `run.sh`, not a gate.
//!
//! Run: `PROBE_CORPUS=full|geolife PROBE_OUT=<dir> [PROBE_TENETS=1] cargo test \
//!       --release --features real-corpus,public-corpus --test detector_move_probe -- --nocapture`
#![cfg(all(feature = "real-corpus", feature = "public-corpus"))]

mod bitwise;
mod corpus;
#[path = "../examples/common/geolife.rs"]
mod geolife;

use bitwise::Corpus;
use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use tracematch::sections::FrequentSection;
use tracematch::{GpsPoint, SectionConfig, SectionEvidenceCache};

const GEOLIFE_MIN_ACTIVITIES: usize = 40;

fn day_of(date: &str) -> Option<i64> {
    let mut it = date.split('-');
    let y: i64 = it.next()?.parse().ok()?;
    let m: i64 = it.next()?.parse().ok()?;
    let d: i64 = it.next()?.get(..2)?.parse().ok()?;
    let yy = if m <= 2 { y - 1 } else { y };
    let era = if yy >= 0 { yy } else { yy - 399 } / 400;
    let yoe = yy - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

fn full() -> Vec<(String, Corpus)> {
    let (tracks, starts, seconds) = corpus::load_tracks("fullcorpus", 1000);
    let sports = tracks
        .iter()
        .map(|(id, _)| (id.clone(), "All".to_string()))
        .collect();
    vec![(
        "full".to_string(),
        Corpus {
            tracks,
            sports,
            starts,
            seconds,
        },
    )]
}

fn geolife_people() -> Vec<(String, Corpus)> {
    let dir = std::env::var("LAB_GEOLIFE_DIR").expect("LAB_GEOLIFE_DIR names the GeoLife Data directory");
    let (trajectories, _) = geolife::load_geolife(std::path::Path::new(&dir), 200, 120);
    let mut by_user: BTreeMap<String, Vec<geolife::GeoTrajectory>> = BTreeMap::new();
    for t in trajectories {
        let user = t.id.split_once('_').map(|(u, _)| u).unwrap_or(&t.id).to_string();
        by_user.entry(user).or_default().push(t);
    }
    let mut out = Vec::new();
    for (user, mut mine) in by_user {
        if mine.len() < GEOLIFE_MIN_ACTIVITIES {
            continue;
        }
        mine.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
        let sports = mine.iter().map(|t| (t.id.clone(), t.sport.clone())).collect();
        let starts = mine
            .iter()
            .filter_map(|t| day_of(&t.date).map(|d| (t.id.clone(), d * 86_400)))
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
                starts,
                seconds,
            },
        ));
    }
    out
}

fn fold_order(
    cache: &mut SectionEvidenceCache,
    existing: &[FrequentSection],
    pool: &[(String, Vec<GpsPoint>)],
    c: &Corpus,
) -> Vec<FrequentSection> {
    let ids: Vec<&str> = pool.iter().map(|(id, _)| id.as_str()).collect();
    bitwise::fold(cache, existing, pool, &ids, c, &SectionConfig::default())
}

fn digests(s: &[FrequentSection]) -> String {
    format!(
        "{:016x}/{:016x}",
        bitwise::catalogue_digest(s),
        bitwise::enrichment_digest(s)
    )
}

/// A digest of the catalogue as a set: each section's line and sorted members,
/// sorted, so it reads the same whatever order the sections were emitted in
/// and whatever ids they were given.
fn set_digest(s: &[FrequentSection]) -> String {
    let mut rows: Vec<String> = s
        .iter()
        .map(|x| {
            let mut m = x.activity_ids.clone();
            m.sort();
            let line: Vec<String> = x
                .polyline
                .iter()
                .map(|p| format!("{:x}{:x}", p.latitude.to_bits(), p.longitude.to_bits()))
                .collect();
            format!("{}|{}", line.join(""), m.join(","))
        })
        .collect();
    rows.sort();
    let mut h: u64 = 0xcbf29ce484222325;
    for b in rows.join("\n").bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn shuffled(tracks: &[(String, Vec<GpsPoint>)], seed: u64) -> Vec<(String, Vec<GpsPoint>)> {
    let mut v = tracks.to_vec();
    let mut s = seed;
    for i in (1..v.len()).rev() {
        s = s
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        v.swap(i, ((s >> 33) as usize) % (i + 1));
    }
    v
}

fn write_tracks(c: &Corpus, dir: &str, name: &str) {
    let mut idx = std::fs::File::create(format!("{dir}/{name}.tracks.idx")).unwrap();
    let mut bin = std::io::BufWriter::new(
        std::fs::File::create(format!("{dir}/{name}.tracks.bin")).unwrap(),
    );
    for (id, pts) in &c.tracks {
        writeln!(idx, "{id} {}", pts.len()).unwrap();
        for p in pts {
            bin.write_all(&p.latitude.to_le_bytes()).unwrap();
            bin.write_all(&p.longitude.to_le_bytes()).unwrap();
        }
    }
}

fn write_sections(s: &[FrequentSection], dir: &str, name: &str) {
    let mut f = std::fs::File::create(format!("{dir}/{name}.sections.jsonl")).unwrap();
    for x in s {
        let mut members = x.activity_ids.clone();
        members.sort();
        let line: Vec<[f64; 2]> = x.polyline.iter().map(|p| [p.latitude, p.longitude]).collect();
        writeln!(
            f,
            "{}",
            serde_json::json!({
                "id": x.id, "sport": x.sport_type, "distance_m": x.distance_meters,
                "visits": x.visit_count, "members": members, "polyline": line,
            })
        )
        .unwrap();
    }
}

#[test]
fn probe() {
    let out = std::env::var("PROBE_OUT").expect("PROBE_OUT names the output directory");
    let which = std::env::var("PROBE_CORPUS").unwrap_or_else(|_| "full".to_string());
    let tenets = std::env::var("PROBE_TENETS").is_ok();
    let write_tracks_too = std::env::var("PROBE_TRACKS").is_ok();
    let corpora = if which == "geolife" { geolife_people() } else { full() };
    let min_len = SectionConfig::default().min_section_length;
    for (name, c) in &corpora {
        let mut cache = SectionEvidenceCache::new();
        let cold = fold_order(&mut cache, &[], &c.tracks, c);
        let d = digests(&cold);
        let w = cache.fold_work();
        println!(
            "FOLD {name} activities {} sections {} digest {d} set {} work recomputes {} members {} rescue {} render {}",
            c.tracks.len(),
            cold.len(),
            set_digest(&cold),
            w.recomputes,
            w.members,
            w.rescue_matches,
            w.render_tests
        );
        write_sections(&cold, &out, name);
        if write_tracks_too {
            write_tracks(c, &out, name);
        }
        if !tenets {
            continue;
        }
        let short: Vec<String> = cold
            .iter()
            .filter(|s| s.distance_meters < min_len)
            .map(|s| format!("{}:{:.1}", s.id, s.distance_meters))
            .collect();
        println!("TENET {name} min_length {} under {min_len} m {}", short.len(), short.join(" "));
        for run in 2..=3 {
            let again = fold_order(&mut SectionEvidenceCache::new(), &[], &c.tracks, c);
            println!("TENET {name} repeat_{run} {}", if digests(&again) == d { "same" } else { "DIFFERS" });
        }
        let ids: Vec<&str> = c.tracks.iter().map(|(id, _)| id.as_str()).collect();
        let seconds = bitwise::seconds_view(&c.tracks, c);
        let config = SectionConfig::default();
        let policy = tracematch::SectionUpdatePolicy::default();
        let mut warm_cache = cache.clone();
        let warm = tracematch::detect_fold(
            &mut warm_cache,
            &cold,
            &tracematch::DetectInput::new(&c.tracks, &c.sports)
                .with_seconds(&seconds)
                .with_start_epochs(&c.starts),
            &[],
            &config,
            &policy,
            None,
        )
        .expect("a fold with no observer is never stopped");
        println!(
            "TENET {name} warm_cache_nothing_new digest {} set {} sections {} added {} dissolved {}",
            if digests(&warm.catalogue) == d { "same" } else { "DIFFERS" },
            if set_digest(&warm.catalogue) == set_digest(&cold) { "same" } else { "DIFFERS" },
            warm.catalogue.len(),
            warm.added.len(),
            warm.dissolved.len()
        );
        if set_digest(&warm.catalogue) != set_digest(&cold) {
            write_sections(&warm.catalogue, &out, &format!("{name}.warm"));
        }
        // The same pool reached in two folds: cold over all but the last
        // tenth, then the rest added over the warm cache.
        let split = c.tracks.len() - (c.tracks.len() / 10).max(1);
        let mut step_cache = SectionEvidenceCache::new();
        let head = fold_order(&mut step_cache, &[], &c.tracks[..split], c);
        let stepped = bitwise::fold(&mut step_cache, &head, &c.tracks, &ids[split..], c, &config);
        println!(
            "TENET {name} cold_then_warm_add_of_{} digest {} set {} sections {}",
            c.tracks.len() - split,
            if digests(&stepped) == d { "same" } else { "DIFFERS" },
            if set_digest(&stepped) == set_digest(&cold) { "same" } else { "DIFFERS" },
            stepped.len()
        );
        if set_digest(&stepped) != set_digest(&cold) {
            write_sections(&stepped, &out, &format!("{name}.stepped"));
        }
        for seed in [1u64, 2, 3] {
            let pool = shuffled(&c.tracks, seed);
            let s = fold_order(&mut SectionEvidenceCache::new(), &[], &pool, c);
            println!(
                "TENET {name} shuffle_{seed} digest {} set {} sections {}",
                if digests(&s) == d { "same" } else { "DIFFERS" },
                if set_digest(&s) == set_digest(&cold) { "same" } else { "DIFFERS" },
                s.len()
            );
            if set_digest(&s) != set_digest(&cold) {
                write_sections(&s, &out, &format!("{name}.shuffle{seed}"));
            }
        }
    }
}

#[allow(dead_code)]
fn unused(_: HashMap<String, String>) {}
