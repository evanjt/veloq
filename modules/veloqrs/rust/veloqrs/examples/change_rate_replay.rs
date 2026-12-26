//! Counts how often sections and routes change per 100 arrivals on a real library.
//!
//! Stores a library in date order through the production engine, detects and
//! applies after each batch, and reads the section ledger and the routes after
//! each step. It prints counts only: no id, name, date or coordinate leaves the
//! process. On demand, never in a gate. The private corpus one at a time takes
//! about 40 minutes and in batches of 50 about 2.5.
//!
//!     cargo run --release -p veloqrs --features measure --example change_rate_replay -- \
//!         --corpus private --batch 50
//!
//! `--corpus` is `private` (the `fullcorpus` directory under `TRACEMATCH_CORPUS`)
//! or `publicN` (the Nth busiest GeoLife logger, `public0` by default, found by
//! `LAB_GEOLIFE_DIR` or the directory `scripts/fetch_geolife.sh` fills).
//! `--batch` is arrivals per detect, `--skip` and `--take` slice the library.

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::path::PathBuf;

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::WorkerPoll;

#[path = "../../tracematch/tests/corpus/mod.rs"]
mod corpus;
#[path = "../../tracematch/examples/common/geolife.rs"]
mod geolife;

struct Act {
    id: String,
    sport: String,
    start: i64,
    pts: Vec<GpsPoint>,
    secs: Vec<u32>,
}

struct Options {
    corpus: String,
    batch: usize,
    skip: usize,
    take: usize,
}

fn options() -> Options {
    let mut o = Options {
        corpus: "private".into(),
        batch: 1,
        skip: 0,
        take: usize::MAX,
    };
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let value = args
            .next()
            .unwrap_or_else(|| panic!("{flag} needs a value"));
        match flag.as_str() {
            "--corpus" => o.corpus = value,
            "--batch" => o.batch = value.parse().expect("--batch is a number"),
            "--skip" => o.skip = value.parse().expect("--skip is a number"),
            "--take" => o.take = value.parse().expect("--take is a number"),
            _ => panic!("unknown flag {flag}"),
        }
    }
    assert!(o.batch > 0, "--batch is at least 1");
    o
}

fn day_start(date: &str) -> Option<i64> {
    let day = date.get(..10)?.parse::<chrono::NaiveDate>().ok()?;
    Some(day.and_hms_opt(6, 0, 0)?.and_utc().timestamp())
}

/// Two activities on one day keep their order and stay an hour apart.
fn spread_same_day(acts: &mut [Act]) {
    let mut seen: HashMap<i64, i64> = HashMap::new();
    for a in acts {
        let k = seen.entry(a.start).or_default();
        a.start += *k * 3600;
        *k += 1;
    }
}

fn data_dir() -> PathBuf {
    match std::env::var("LAB_GEOLIFE_DIR") {
        Ok(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tracematch/geolife/Geolife Trajectories 1.3/Data"),
    }
}

fn load(o: &Options) -> Vec<Act> {
    let mut out: Vec<Act>;
    if o.corpus == "private" {
        let (tracks, _, secs) = corpus::load_tracks("fullcorpus", 1000);
        let meta_path = corpus::dir("fullcorpus").join("_meta.json");
        let meta: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(meta_path).expect("_meta.json"))
                .expect("_meta.json is JSON");
        out = tracks
            .into_iter()
            .filter_map(|(id, pts)| {
                let m = meta.get(&id)?;
                let start = day_start(m.get("date")?.as_str()?)?;
                Some(Act {
                    sport: m
                        .get("type")
                        .and_then(|t| t.as_str())
                        .unwrap_or("Ride")
                        .into(),
                    start,
                    secs: secs.get(&id).cloned().unwrap_or_default(),
                    id,
                    pts,
                })
            })
            .collect();
    } else {
        let rank: usize = o.corpus.trim_start_matches("public").parse().unwrap_or(0);
        let dir = data_dir();
        assert!(
            dir.is_dir(),
            "GeoLife not found at {}. Fetch it with tracematch/scripts/fetch_geolife.sh or set LAB_GEOLIFE_DIR.",
            dir.display()
        );
        let (all, _) = geolife::load_geolife(&dir, usize::MAX, usize::MAX);
        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        for t in &all {
            *counts
                .entry(t.id.split('_').next().unwrap().into())
                .or_default() += 1;
        }
        let mut by: Vec<_> = counts.into_iter().collect();
        by.sort_by_key(|(u, n)| (std::cmp::Reverse(*n), u.clone()));
        let user = by.get(rank).expect("no logger at that rank").0.clone();
        out = all
            .into_iter()
            .filter(|t| t.id.split('_').next() == Some(user.as_str()))
            .filter_map(|t| {
                Some(Act {
                    start: day_start(&t.date)?,
                    id: t.id,
                    sport: t.sport,
                    pts: t.points,
                    secs: t.seconds,
                })
            })
            .collect();
    }
    out.sort_by(|a, b| (a.start, &a.id).cmp(&(b.start, &b.id)));
    spread_same_day(&mut out);
    out.into_iter().skip(o.skip).take(o.take).collect()
}

type P = (f64, f64);

fn plane(line: &[GpsPoint], o: &GpsPoint) -> Vec<P> {
    let kx = 111_320.0 * o.latitude.to_radians().cos();
    line.iter()
        .map(|p| {
            (
                (p.longitude - o.longitude) * kx,
                (p.latitude - o.latitude) * 110_574.0,
            )
        })
        .collect()
}

fn resample(line: &[P], step: f64) -> Vec<P> {
    let mut out = vec![];
    let Some(&first) = line.first() else {
        return out;
    };
    out.push(first);
    let mut need = step;
    for w in line.windows(2) {
        let (a, b) = (w[0], w[1]);
        let l = (b.0 - a.0).hypot(b.1 - a.1);
        let mut at = need;
        while at <= l {
            let t = at / l;
            out.push((a.0 + t * (b.0 - a.0), a.1 + t * (b.1 - a.1)));
            at += step;
        }
        need = at - l;
    }
    out
}

/// Metres to the line, and whether the nearest place is past an end of it.
fn off(p: P, line: &[P]) -> (f64, bool) {
    let mut best = (f64::INFINITY, true);
    let last = line.len() - 2;
    for (i, w) in line.windows(2).enumerate() {
        let (a, b) = (w[0], w[1]);
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let l2 = dx * dx + dy * dy;
        let t = if l2 == 0.0 {
            0.0
        } else {
            ((p.0 - a.0) * dx + (p.1 - a.1) * dy) / l2
        };
        let c = t.clamp(0.0, 1.0);
        let d = (p.0 - a.0 - c * dx).hypot(p.1 - a.1 - c * dy);
        if d < best.0 {
            best = (d, (i == 0 && t < 0.0) || (i == last && t > 1.0));
        }
    }
    best
}

#[derive(Clone, Copy, Default)]
struct Gap {
    p95: f64,
    start: f64,
    end: f64,
}

/// Sideways distance over the ground both lines cover, the worse direction, and the end moves.
fn gap(a: &[GpsPoint], b: &[GpsPoint]) -> Gap {
    if a.len() < 2 || b.len() < 2 {
        return Gap {
            p95: -1.0,
            ..Default::default()
        };
    }
    let (pa, pb) = (plane(a, &a[0]), plane(b, &a[0]));
    let d = |x: P, y: P| (x.0 - y.0).hypot(x.1 - y.1);
    let mut g = Gap {
        start: d(pa[0], pb[0]),
        end: d(pa[pa.len() - 1], pb[pb.len() - 1]),
        p95: 0.0,
    };
    for (from, to) in [(&pa, &pb), (&pb, &pa)] {
        let mut v: Vec<f64> = resample(from, 10.0)
            .iter()
            .map(|p| off(*p, to))
            .filter(|x| !x.1)
            .map(|x| x.0)
            .collect();
        v.sort_by(f64::total_cmp);
        if !v.is_empty() {
            g.p95 = g.p95.max(v[((v.len() - 1) as f64 * 0.95).round() as usize]);
        }
    }
    g
}

/// Whether any of the track runs within 50 m of the line.
fn touches(track: &[GpsPoint], line: &[GpsPoint]) -> bool {
    if track.len() < 2 || line.is_empty() {
        return false;
    }
    let o = line[0];
    let l = resample(&plane(line, &o), 25.0);
    let (x0, x1) = l
        .iter()
        .fold((f64::MAX, f64::MIN), |a, p| (a.0.min(p.0), a.1.max(p.0)));
    let (y0, y1) = l
        .iter()
        .fold((f64::MAX, f64::MIN), |a, p| (a.0.min(p.1), a.1.max(p.1)));
    let near: Vec<P> = resample(&plane(track, &o), 15.0)
        .into_iter()
        .filter(|p| p.0 > x0 - 50.0 && p.0 < x1 + 50.0 && p.1 > y0 - 50.0 && p.1 < y1 + 50.0)
        .collect();
    l.iter()
        .any(|a| near.iter().any(|b| (a.0 - b.0).hypot(a.1 - b.1) < 50.0))
}

#[derive(Clone, PartialEq)]
struct Sec {
    line: Vec<GpsPoint>,
    rep: String,
    members: BTreeSet<String>,
}

fn view(e: &mut PersistentEngine) -> BTreeMap<String, Sec> {
    e.get_sections()
        .iter()
        .filter(|s| !s.is_user_defined)
        .map(|s| {
            let sec = Sec {
                line: s.polyline.to_vec(),
                rep: s.representative_activity_id.clone(),
                members: s.activity_ids.iter().cloned().collect(),
            };
            (s.id.clone(), sec)
        })
        .collect()
}

const SIDEWAYS: [f64; 4] = [5.0, 15.0, 25.0, 50.0];
const ENDS: [f64; 4] = [10.0, 25.0, 50.0, 100.0];

fn band(v: f64, edges: &[f64; 4]) -> usize {
    edges.iter().position(|e| v < *e).unwrap_or(edges.len())
}

fn band_names(edges: &[f64; 4], unit: &str) -> Vec<String> {
    let mut names = vec![format!("<{} {unit}", edges[0])];
    for w in edges.windows(2) {
        names.push(format!("{}-{} {unit}", w[0], w[1]));
    }
    names.push(format!(">={} {unit}", edges[3]));
    names
}

/// What an adopted line did to the one it replaced. A line is unmoved when it
/// is the same line by the rule that counts a return.
fn adoption_class(g: Gap, swapped: bool) -> &'static str {
    if g.p95 < 0.0 {
        "no line to compare"
    } else if g.p95 >= 10.0 {
        "sideways 10 m or more"
    } else if g.p95 >= 5.0 {
        "sideways 5-10 m"
    } else if g.start.max(g.end) >= 100.0 {
        "ends alone, 100 m or more"
    } else if g.start.max(g.end) >= 50.0 {
        "ends alone, 50-100 m"
    } else if g.start.max(g.end) >= 25.0 {
        "ends alone, 25-50 m"
    } else if g.start.max(g.end) >= 10.0 {
        "ends alone, 10-25 m"
    } else if swapped {
        "unmoved, reference swapped"
    } else {
        "unmoved, same reference"
    }
}

/// Adopted lines of one class, and those of them that went back.
#[derive(Default)]
struct Split {
    adopted: u64,
    quiet: u64,
    back: u64,
    back_quiet: u64,
    back_swapped: u64,
    back_arrival_is_reference: u64,
    back_no_arrival_near: u64,
    back_longer: u64,
}

#[derive(Default)]
struct Counts {
    rows: BTreeMap<String, u64>,
    quiet_rows: BTreeMap<String, u64>,
    rebased_beside: BTreeMap<String, u64>,
    split: BTreeMap<&'static str, Split>,
    adopted: u64,
    adopted_back_5: u64,
    restored_10: u64,
    unchanged_members_far: u64,
    sideways: [u64; 5],
    ends: [u64; 5],
    route_reference: u64,
    route_reversed: u64,
    route_joined: u64,
    route_left: u64,
}

fn main() {
    let o = options();
    let acts = load(&o);
    assert!(!acts.is_empty(), "the corpus gave no activities");
    println!(
        "corpus {} batch {} activities {}",
        o.corpus,
        o.batch,
        acts.len()
    );

    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("change_rate.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let conn = Connection::open(&path).expect("read connection");

    let mut c = Counts::default();
    let mut last: BTreeMap<String, Sec> = BTreeMap::new();
    let mut lines_before: HashMap<String, VecDeque<(usize, Vec<GpsPoint>)>> = HashMap::new();
    let mut retired_at: HashMap<String, usize> = HashMap::new();
    let mut groups: BTreeMap<String, (String, BTreeSet<String>)> = BTreeMap::new();
    let mut reps: HashMap<String, Vec<(usize, String)>> = HashMap::new();
    let mut seen = 0i64;
    let mut arrived = 0usize;

    for chunk in acts.chunks(o.batch) {
        for a in chunk {
            engine
                .add_activity(a.id.clone(), a.pts.clone(), a.sport.clone())
                .expect("add_activity");
            engine
                .update_activity_metadata(&a.id, Some(a.start), None, None, None)
                .expect("metadata");
            if a.secs.len() == a.pts.len() {
                engine.set_time_streams_flat(&[a.id.clone()], &a.secs, &[0]);
            }
        }
        arrived += chunk.len();
        let handle = engine.detect_sections_background();
        let (main, cache) = handle.recv_state_with_cache();
        let WorkerPoll::Ready((sections, ids)) = main else {
            panic!("the detect did not finish")
        };
        engine
            .apply_sections_with_cache(sections, cache)
            .expect("apply");
        engine.save_processed_activity_ids(&ids).expect("processed");

        let now = view(&mut engine);
        let rows: Vec<(i64, String, String, Option<String>, bool)> = conn
            .prepare("SELECT id, section_id, kind, details, quiet FROM section_history WHERE id > ?1 ORDER BY id")
            .unwrap()
            .query_map([seen], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect();
        if let Some(r) = rows.last() {
            seen = r.0;
        }
        let new: BTreeSet<&str> = chunk.iter().map(|a| a.id.as_str()).collect();
        let step_no = arrived;
        let reason_of = |details: &Option<String>| -> Option<String> {
            let d: serde_json::Value = serde_json::from_str(details.as_deref()?).ok()?;
            Some(d.get("reason")?.as_str()?.to_string())
        };
        let recut_reasons: HashMap<&str, String> = rows
            .iter()
            .filter(|r| r.2 == "recut")
            .map(|r| (r.1.as_str(), reason_of(&r.3).unwrap_or("no reason".into())))
            .collect();
        for (_, sid, kind, details, quiet) in &rows {
            *c.rows.entry(kind.clone()).or_default() += 1;
            if *quiet {
                *c.quiet_rows.entry(kind.clone()).or_default() += 1;
            }
            if kind == "pr_rebased" {
                let beside = recut_reasons
                    .get(sid.as_str())
                    .map_or("no re-cut row".to_string(), |r| format!("re-cut, {r}"));
                *c.rebased_beside.entry(beside).or_default() += 1;
            }
            if kind == "dissolved" {
                retired_at.insert(sid.clone(), step_no);
            }
            if kind == "restored"
                && retired_at
                    .remove(sid)
                    .is_some_and(|at| step_no - at <= 10 + o.batch - 1)
            {
                c.restored_10 += 1;
            }
            if kind != "recut" {
                continue;
            }
            let (b, a) = (last.get(sid), now.get(sid));
            let none: Vec<GpsPoint> = vec![];
            let (lb, la) = (b.map_or(&none, |s| &s.line), a.map_or(&none, |s| &s.line));
            let g = gap(lb, la);
            if g.p95 >= 0.0 {
                c.sideways[band(g.p95, &SIDEWAYS)] += 1;
                c.ends[band(g.start.max(g.end), &ENDS)] += 1;
            }
            let d: serde_json::Value = details
                .as_deref()
                .and_then(|d| serde_json::from_str(d).ok())
                .unwrap_or_default();
            if d.get("reason").and_then(|r| r.as_str()) == Some("adopted") {
                c.adopted += 1;
                let returned = lines_before.get(sid).is_some_and(|h| {
                    h.iter().any(|(at, line)| {
                        step_no - at <= 5 + o.batch - 1 && {
                            let h = gap(line, la);
                            h.p95 >= 0.0 && h.p95 < 5.0 && h.start < 10.0 && h.end < 10.0
                        }
                    })
                });
                let swapped = matches!((b, a), (Some(x), Some(y)) if x.rep != y.rep);
                let s = c.split.entry(adoption_class(g, swapped)).or_default();
                s.adopted += 1;
                s.quiet += u64::from(*quiet);
                if returned {
                    c.adopted_back_5 += 1;
                    s.back += 1;
                    s.back_quiet += u64::from(*quiet);
                    s.back_swapped += u64::from(swapped);
                    let to = d.get("to_reference").and_then(|r| r.as_str());
                    s.back_arrival_is_reference += u64::from(to.is_some_and(|r| new.contains(r)));
                    let near = chunk
                        .iter()
                        .any(|t| touches(&t.pts, lb) || touches(&t.pts, la));
                    s.back_no_arrival_near += u64::from(!near);
                    let m = |k: &str| d.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
                    s.back_longer += u64::from(m("to_distance_m") > m("from_distance_m"));
                }
            }
            let same_members = matches!((b, a), (Some(x), Some(y)) if x.members == y.members);
            let near_arrival = chunk
                .iter()
                .any(|t| touches(&t.pts, lb) || touches(&t.pts, la));
            if same_members && !near_arrival && !new.is_empty() {
                c.unchanged_members_far += 1;
            }
        }
        for (sid, s) in &now {
            if let Some(b) = last.get(sid)
                && b.line != s.line
            {
                let h = lines_before.entry(sid.clone()).or_default();
                h.push_back((step_no, b.line.clone()));
                if h.len() > 12 {
                    h.pop_front();
                }
            }
        }
        last = now;

        let g: BTreeMap<String, (String, BTreeSet<String>)> = {
            for _ in 0..2 {
                if !engine.groups_are_dirty() {
                    break;
                }
                let computed = engine.regroup_snapshot().compute();
                engine.swap_regroup(&computed);
            }
            engine
                .get_groups()
                .iter()
                .filter(|g| g.activity_ids.len() > 1)
                .map(|g| {
                    (
                        g.group_id.clone(),
                        (
                            g.representative_id.clone(),
                            g.activity_ids.iter().cloned().collect(),
                        ),
                    )
                })
                .collect()
        };
        for (id, (rep, members)) in &g {
            let Some((old_rep, old_members)) = groups.get(id) else {
                continue;
            };
            if members.difference(old_members).count() > 0 {
                c.route_joined += 1;
            }
            if old_members.difference(members).count() > 0 {
                c.route_left += 1;
            }
            if rep != old_rep {
                c.route_reference += 1;
                let h = reps.entry(id.clone()).or_default();
                if h.iter().any(|(_, r)| r == rep) {
                    c.route_reversed += 1;
                }
                h.push((step_no, old_rep.clone()));
            }
        }
        groups = g;
        if (arrived / o.batch) % 50 == 0 {
            println!(
                "arrived {arrived} sections {} ledger rows {seen}",
                last.len()
            );
        }
    }

    let per = |n: u64| n as f64 * 100.0 / arrived as f64;
    println!(
        "\nper 100 arrivals, {arrived} arrivals in batches of {}",
        o.batch
    );
    let total: u64 = c.rows.values().sum();
    println!("ledger rows {:.1}", per(total));
    for (kind, n) in &c.rows {
        println!("  {kind} {:.1}", per(*n));
    }
    println!(
        "adopted re-cuts {:.1}, back within five arrivals {:.1}",
        per(c.adopted),
        per(c.adopted_back_5)
    );
    println!(
        "adopted re-cuts by what the line did: adopted, quiet, back, back and quiet, back with the reference swapped, back with the arrival as reference, back with no arrival within 50 m, back and longer"
    );
    for (class, s) in &c.split {
        println!(
            "  {class}: {:.1}, {:.1}, {:.1}, {:.1}, {:.1}, {:.1}, {:.1}, {:.1}",
            per(s.adopted),
            per(s.quiet),
            per(s.back),
            per(s.back_quiet),
            per(s.back_swapped),
            per(s.back_arrival_is_reference),
            per(s.back_no_arrival_near),
            per(s.back_longer)
        );
    }
    let sum = |f: fn(&Split) -> u64| c.split.values().map(f).sum::<u64>();
    println!(
        "told adopted re-cuts {:.1}, back within five arrivals {:.1}",
        per(sum(|s| s.adopted - s.quiet)),
        per(sum(|s| s.back - s.back_quiet))
    );
    println!("quiet rows by kind");
    for (kind, n) in &c.quiet_rows {
        println!("  {kind} {:.1}", per(*n));
    }
    println!("pr_rebased rows by the section's re-cut row in the same step");
    for (beside, n) in &c.rebased_beside {
        println!("  {beside} {:.1}", per(*n));
    }
    println!(
        "retired sections restored within ten arrivals {:.1}",
        per(c.restored_10)
    );
    println!(
        "re-draws, same members, no arrival within 50 m {:.1}",
        per(c.unchanged_members_far)
    );
    println!("re-cuts by sideways move");
    for (name, n) in band_names(&SIDEWAYS, "m").iter().zip(c.sideways) {
        println!("  {name} {:.1}", per(n));
    }
    println!("re-cuts by end move");
    for (name, n) in band_names(&ENDS, "m").iter().zip(c.ends) {
        println!("  {name} {:.1}", per(n));
    }
    println!(
        "routes: reference changes {:.1}, reversals {:.1}, joins {:.1}, leavings {:.1}",
        per(c.route_reference),
        per(c.route_reversed),
        per(c.route_joined),
        per(c.route_left)
    );
}
