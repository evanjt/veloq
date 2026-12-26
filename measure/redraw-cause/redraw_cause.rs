//! Evidence probe, not a gate: which stage of detection redraws a section
//! when the arriving activity never went near it. Needs the trace hooks in
//! `hooks.patch` applied to the detector. Prints counts only.
//!
//! PROBE_CORPUS=full|geolife  PROBE_LIMIT=n  PROBE_CHAIN_OFF=1  PROBE_QUANT=deg  PROBE_MODE=drip|grid
mod bitwise;
mod corpus;
mod geolife_corpus;

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::Ordering;

use bitwise::{Corpus, seconds_view};
use tracematch::sections::probe::{self, Attempt};
use tracematch::{
    DetectInput, FrequentSection, GpsPoint, SectionConfig, SectionEvidenceCache,
    SectionUpdatePolicy, Tunables, detect_batch, detect_fold,
};

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.is_empty())
}

fn load() -> Corpus {
    let mut c = if env("PROBE_CORPUS").as_deref() == Some("geolife") {
        geolife_corpus::load_busiest()
    } else {
        let (tracks, starts, seconds) = corpus::load_tracks("fullcorpus", 1000);
        let sports = tracks.iter().map(|(id, _)| (id.clone(), "All".to_string())).collect();
        Corpus { tracks, sports, starts, seconds }
    };
    if let Some(n) = env("PROBE_LIMIT").and_then(|v| v.parse::<usize>().ok()) {
        c.tracks.truncate(n);
    }
    c
}

// Flat metres about the line's own latitude: good to a metre over a section.
struct Flat {
    xy: Vec<(f64, f64)>,
    lat0: f64,
    bb: (f64, f64, f64, f64),
}
const M_LAT: f64 = 111_320.0;
fn flat_at(lat0: f64, p: &GpsPoint) -> (f64, f64) {
    (p.longitude * M_LAT * lat0.to_radians().cos(), p.latitude * M_LAT)
}
impl Flat {
    fn new(l: &[GpsPoint]) -> Self {
        let lat0 = l[0].latitude;
        let xy: Vec<(f64, f64)> = l.iter().map(|p| flat_at(lat0, p)).collect();
        let mut bb = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for &(x, y) in &xy {
            bb = (bb.0.min(x), bb.1.min(y), bb.2.max(x), bb.3.max(y));
        }
        Flat { xy, lat0, bb }
    }
    fn dist(&self, p: &GpsPoint, cap: f64) -> f64 {
        let (x, y) = flat_at(self.lat0, p);
        if x < self.bb.0 - cap || x > self.bb.2 + cap || y < self.bb.1 - cap || y > self.bb.3 + cap {
            return f64::MAX;
        }
        let mut best = f64::MAX;
        for w in self.xy.windows(2) {
            let (ax, ay, bx, by) = (w[0].0, w[0].1, w[1].0, w[1].1);
            let (dx, dy) = (bx - ax, by - ay);
            let len2 = dx * dx + dy * dy;
            let t = if len2 == 0.0 { 0.0 } else { (((x - ax) * dx + (y - ay) * dy) / len2).clamp(0.0, 1.0) };
            let (ex, ey) = (x - ax - t * dx, y - ay - t * dy);
            best = best.min(ex * ex + ey * ey);
        }
        best.sqrt()
    }
    // Nearest approach of a track, exact under `cap` and `cap` or more past it.
    fn gap(&self, track: &[GpsPoint], cap: f64) -> f64 {
        track.iter().map(|p| self.dist(p, cap)).fold(f64::MAX, f64::min).min(cap)
    }
}
fn share(a: &[GpsPoint], b: &Flat, tol: f64) -> f64 {
    a.iter().filter(|p| b.dist(p, tol) <= tol).count() as f64 / a.len() as f64
}
fn ends_within(a: &[GpsPoint], b: &[GpsPoint], tol: f64) -> bool {
    let d = |p: &GpsPoint, q: &GpsPoint| tracematch::geo_utils::haversine_distance(p, q);
    let (a0, a1, b0, b1) = (&a[0], &a[a.len() - 1], &b[0], &b[b.len() - 1]);
    (d(a0, b0) <= tol && d(a1, b1) <= tol) || (d(a0, b1) <= tol && d(a1, b0) <= tol)
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Fate {
    Swapped,
    RecutSmall,
    Recut,
    Dropped,
}

/// What became of `old` among the lines of `now` that are not also in the old catalogue.
fn fate<'a>(old: &FrequentSection, now: &[&'a FrequentSection]) -> (Fate, Option<&'a FrequentSection>) {
    let fo = Flat::new(&old.polyline);
    let mut best: Option<(f64, &FrequentSection)> = None;
    for o in now {
        let s = share(&old.polyline, &Flat::new(&o.polyline), 50.0);
        if s >= 0.5 && best.is_none_or(|(b, _)| s > b) {
            best = Some((s, o));
        }
    }
    let Some((_, o)) = best else { return (Fate::Dropped, None) };
    let fn_ = Flat::new(&o.polyline);
    let untold = share(&old.polyline, &fn_, 25.0) >= 0.95
        && share(&o.polyline, &fo, 25.0) >= 0.95
        && ends_within(&old.polyline, &o.polyline, 50.0);
    let f = match (untold, old.representative_activity_id == o.representative_activity_id) {
        (true, false) => Fate::Swapped,
        (true, true) => Fate::RecutSmall,
        _ => Fate::Recut,
    };
    (f, Some(o))
}

type Nodes = HashMap<(u64, u64), Attempt>;

/// The first stage whose output for this section's ground differs. A
/// re-queued remainder is followed to the drawn node it was left by.
fn first_divergence(b: Option<&Attempt>, after: &[Attempt], before: &Nodes, depth: usize) -> &'static str {
    let Some(b) = b else { return "0 no trace" };
    if after.is_empty() {
        return "0 cluster not cut";
    }
    if !after.iter().any(|a| a.ref_lat == b.ref_lat) {
        return "1 grid latitude stepped";
    }
    let same_cells: Vec<&Attempt> = after.iter().filter(|a| a.cells == b.cells).collect();
    let Some(a) = same_cells.iter().filter(|a| a.tracks == b.tracks).max_by_key(|a| a.stage) else {
        if !same_cells.is_empty() {
            return "2 node gained or lost a track";
        }
        if !b.requeued {
            return "3 boundaries: first-pass node changed";
        }
        let Some(parent) = b.parent else { return "5 order: orphan pool remainder changed" };
        if depth > 8 {
            return "5 order: remainder chain too deep";
        }
        return match first_divergence(before.get(&parent), after, before, depth + 1) {
            "0 same to the draw" => "5 order: remainder of an unchanged drawn node changed",
            "0 no trace" => "5 order: remainder, parent not traced",
            "2 node gained or lost a track" => "2 via remainder: parent node gained or lost a track",
            "3 boundaries: first-pass node changed" => "3 via remainder: boundaries, first-pass node changed",
            "4 portions of the same node changed" => "4 via remainder: portions of the parent node changed",
            "6 support: visit floor moved" => "6 via remainder: support, visit floor moved",
            "7 draw: same candidate not drawn" | "7 draw: same candidate drawn differently" => "7 via remainder: parent drawn differently",
            other => other,
        };
    };
    if a.portions_in != b.portions_in {
        return "4 portions of the same node changed";
    }
    if a.stage < 1 {
        return "5 order: backed off in selection";
    }
    if a.portions != b.portions || a.trimmed != b.trimmed {
        return "5 order: trimmed differently";
    }
    if a.required != b.required || (a.opportunity > 200) != (b.opportunity > 200) {
        return "6 support: visit floor moved";
    }
    if a.stage < 3 {
        return "7 draw: same candidate not drawn";
    }
    if a.drawn != b.drawn {
        return "7 draw: same candidate drawn differently";
    }
    if depth > 0 {
        return "0 same to the draw";
    }
    if a.chain_dropped != b.chain_dropped {
        return "8 chain: recount floor dropped or restored it";
    }
    if a.chain != b.chain {
        return "8 chain: alignment re-cut it";
    }
    if a.seam != b.seam {
        return "9 seam reconcile";
    }
    "0 same trace"
}

fn passes(s: &FrequentSection) -> Vec<(String, u32, u32)> {
    let mut v: Vec<_> = s.activity_portions.iter().map(|p| (p.activity_id.clone(), p.start_index, p.end_index)).collect();
    v.sort();
    v
}

#[derive(Default)]
struct Tally {
    by: BTreeMap<(&'static str, Fate), usize>,
    members_same: usize,
    passes_same: usize,
    with_line: usize,
    gaps: Vec<f64>,
    n: usize,
}
impl Tally {
    fn add(&mut self, cause: &'static str, f: Fate, old: &FrequentSection, new: Option<&FrequentSection>, gap: f64) {
        self.n += 1;
        *self.by.entry((cause, f)).or_default() += 1;
        self.gaps.push(gap);
        if let Some(o) = new {
            self.with_line += 1;
            if o.activity_ids == old.activity_ids { self.members_same += 1; }
            if passes(o) == passes(old) { self.passes_same += 1; }
        }
    }
    fn print(&mut self, name: &str) {
        self.gaps.sort_by(f64::total_cmp);
        let med = self.gaps.get(self.gaps.len() / 2).copied().unwrap_or(0.0);
        println!("R {name}: {} redraws, median arrival gap {:.0} m; a line remains for {}, of those member list same {}, passes same {}",
            self.n, med, self.with_line, self.members_same, self.passes_same);
        let mut causes: BTreeMap<&str, [usize; 4]> = BTreeMap::new();
        for (&(c, f), &k) in &self.by {
            causes.entry(c).or_default()[f as usize] += k;
        }
        println!("R {name}:   {:<46} {:>6} {:>6} {:>8} {:>6} {:>8} {:>6}", "first stage to differ", "all", "share", "swapped", "small", "re-cut", "gone");
        for (c, v) in causes {
            let t: usize = v.iter().sum();
            println!("R {name}:   {:<46} {:>6} {:>5.1}% {:>8} {:>6} {:>8} {:>6}", c, t, 100.0 * t as f64 / self.n.max(1) as f64, v[0], v[1], v[2], v[3]);
        }
    }
}

#[test]
fn redraws_by_first_divergent_stage() {
    if env("PROBE_MODE").as_deref() == Some("grid") {
        return;
    }
    let c = load();
    let cfg = SectionConfig::default();
    probe::CHAIN_OFF.store(env("PROBE_CHAIN_OFF").is_some(), Ordering::Relaxed);
    if let Some(q) = env("PROBE_QUANT").and_then(|v| v.parse::<f64>().ok()) {
        probe::QUANT_BITS.store(q.to_bits(), Ordering::Relaxed);
    }
    let mut cache = SectionEvidenceCache::new();
    let mut cat: Vec<FrequentSection> = Vec::new();
    let mut trace: HashMap<u64, Attempt> = HashMap::new();
    let mut nodes: Nodes = HashMap::new();
    let (mut all, mut e50, mut e200, mut e1k, mut near) = (Tally::default(), Tally::default(), Tally::default(), Tally::default(), Tally::default());
    let (mut line_steps, mut kept, mut cross_steps, mut cross_lines, mut cross_kept) = (0usize, 0usize, 0usize, 0usize, 0usize);
    let (mut added_far, mut added) = (0usize, 0usize);
    for n in 1..=c.tracks.len() {
        let pool = &c.tracks[..n];
        let (id, track) = (&pool[n - 1].0, &pool[n - 1].1);
        let out = detect_fold(&mut cache, &cat,
            &DetectInput::new(pool, &c.sports).with_seconds(&seconds_view(pool, &c)).with_start_epochs(&c.starts),
            &[id.as_str()], &cfg, &SectionUpdatePolicy::default(), None);
        let now = match out { Ok(r) => r.catalogue, Err(_) => panic!("fold stopped") };
        let after = probe::drain();
        let now_keys: HashMap<u64, &FrequentSection> = now.iter().map(|s| (probe::line_key(&s.polyline), s)).collect();
        let old_keys: HashMap<u64, &FrequentSection> = cat.iter().map(|s| (probe::line_key(&s.polyline), s)).collect();
        let fresh: Vec<&FrequentSection> = now.iter().filter(|s| !old_keys.contains_key(&probe::line_key(&s.polyline))).collect();
        let mut crossed = false;
        for s in &cat {
            line_steps += 1;
            let key = probe::line_key(&s.polyline);
            let b = trace.get(&key);
            // A kept line counts only when this arrival's cut emitted it, so a
            // cluster the fold left alone is never read as stepped.
            let is_kept = now_keys.contains_key(&key);
            let stepped = b.is_some_and(|b| match is_kept {
                true => after.iter().any(|a| a.fin == key && a.ref_lat != b.ref_lat),
                false => !after.is_empty() && !after.iter().any(|a| a.ref_lat == b.ref_lat),
            });
            if stepped { crossed = true; cross_lines += 1; }
            if is_kept {
                kept += 1;
                if stepped { cross_kept += 1; }
                continue;
            }
            let (f, new) = fate(s, &fresh);
            let cause = first_divergence(b, &after, &nodes, 0);
            let gap_old = Flat::new(&s.polyline).gap(track, 2000.0);
            let gap = new.map_or(gap_old, |o| gap_old.min(Flat::new(&o.polyline).gap(track, 2000.0)));
            all.add(cause, f, s, new, gap);
            if gap > 50.0 { e50.add(cause, f, s, new, gap); } else { near.add(cause, f, s, new, gap); }
            if gap > 200.0 { e200.add(cause, f, s, new, gap); }
            if gap >= 1000.0 { e1k.add(cause, f, s, new, gap); }
        }
        for s in &fresh {
            // A line with no old line under it: new ground, or the far side of a re-cut.
            if !cat.iter().any(|o| share(&s.polyline, &Flat::new(&o.polyline), 50.0) >= 0.5) {
                added += 1;
                if Flat::new(&s.polyline).gap(track, 2000.0) > 50.0 { added_far += 1; }
            }
        }
        if crossed { cross_steps += 1; }
        for a in after {
            nodes.insert((a.cells, a.tracks), a.clone());
            if a.stage == 3 && !a.chain_dropped && a.fin != 0 {
                trace.insert(a.fin, a);
            }
        }
        cat = now;
        if n % 100 == 0 { eprintln!("step {n}: {} sections, {} redraws so far", cat.len(), all.n); }
    }
    let name = format!("{} chain_off={} lattice={}", env("PROBE_CORPUS").unwrap_or("full".into()), env("PROBE_CHAIN_OFF").is_some(), env("PROBE_QUANT").unwrap_or("0.1".into()));
    println!("R {name}: {} arrivals, {} sections at the end, {line_steps} line-steps, {kept} kept, {} redrawn", c.tracks.len(), cat.len(), all.n);
    println!("R {name}: lines on ground no old line covered {added}, of them over 50 m from the arrival {added_far}");
    println!("R {name}: arrivals that stepped a cluster's lattice latitude {cross_steps}; lines in those clusters {cross_lines}, kept {cross_kept}");
    all.print(&format!("{name} ALL"));
    near.print(&format!("{name} NEAR arrival within 50 m"));
    e50.print(&format!("{name} FAR arrival over 50 m from old and new line"));
    e200.print(&format!("{name} FAR200 arrival over 200 m away"));
    e1k.print(&format!("{name} FAR1K arrival 1 km or more away"));
}

/// The whole pool cut at its own lattice latitude and one step either side,
/// under today's grid and under each option for it.
#[test]
fn forced_lattice_step_by_grid_option() {
    if env("PROBE_MODE").as_deref() != Some("grid") {
        return;
    }
    let c = load();
    let cfg = SectionConfig::default();
    let secs = seconds_view(&c.tracks, &c);
    let cut = |lat: Option<f64>, tun: &Tunables| {
        let mut input = DetectInput::new(&c.tracks, &c.sports).with_seconds(&secs).with_start_epochs(&c.starts);
        if let Some(l) = lat { input = input.with_projection_lat(l); }
        let s = detect_batch(&input, &cfg, tun).sections;
        (s, probe::drain())
    };
    // The busiest cluster's latitude and its lines, as cut with no hold.
    let home = |sections: &[FrequentSection], log: &[Attempt]| -> (f64, Vec<FrequentSection>) {
        let mut calls: HashMap<u64, (usize, f64)> = HashMap::new();
        for a in log { *calls.entry(a.call).or_insert((0, a.ref_lat)) = (a.cluster_tracks, a.ref_lat); }
        let (&call, &(_, lat)) = calls.iter().max_by_key(|(_, v)| v.0).unwrap();
        let keys: std::collections::HashSet<u64> = log.iter().filter(|a| a.call == call && a.fin != 0).map(|a| a.fin).collect();
        (lat, sections.iter().filter(|s| keys.contains(&probe::line_key(&s.polyline))).cloned().collect())
    };
    let compare = |name: &str, base: &[FrequentSection], other: &[FrequentSection]| {
        let keys: std::collections::HashSet<u64> = other.iter().map(|s| probe::line_key(&s.polyline)).collect();
        let fresh: Vec<&FrequentSection> = other.iter().collect();
        let mut t = [0usize; 5];
        for s in base {
            if keys.contains(&probe::line_key(&s.polyline)) { t[4] += 1; continue; }
            t[fate(s, &fresh).0 as usize] += 1;
        }
        println!("G {name}: {} lines, identical {}, swapped {}, small re-cut {}, re-cut {}, gone {}", base.len(), t[4], t[0], t[1], t[2], t[3]);
    };
    let (s0, l0) = cut(None, &Tunables::DEFAULT);
    let (lat, base) = home(&s0, &l0);
    let lng = base.iter().map(|s| s.polyline[0].longitude).sum::<f64>() / base.len().max(1) as f64;
    println!("G busiest cluster: lattice latitude {lat:.1}, {} lines", base.len());
    for (name, origin) in [("today, columns from longitude 0", 0.0), ("origin on a 1 degree lattice", lng.round()), ("origin on a 0.1 degree lattice", (lng * 10.0).round() / 10.0)] {
        probe::ORIGIN_LNG_BITS.store(f64::to_bits(origin), Ordering::Relaxed);
        let (s, l) = cut(None, &Tunables::DEFAULT);
        let (_, b) = home(&s, &l);
        if origin != 0.0 { compare(&format!("{name}, same latitude, against today"), &base, &b); }
        for step in [-0.1, 0.1] {
            let (o, _) = cut(Some(lat + step), &Tunables::DEFAULT);
            compare(&format!("{name}, latitude {step:+.1}"), &b, &o);
        }
    }
    probe::ORIGIN_LNG_BITS.store(0, Ordering::Relaxed);
    let wide = Tunables { ref_lat_quant_deg: 1.0, ..Tunables::DEFAULT };
    let (s, l) = cut(None, &wide);
    let (wlat, b) = home(&s, &l);
    compare(&format!("1 degree lattice at {wlat:.0}, against today"), &base, &b);
    for step in [-1.0, 1.0] {
        let (o, _) = cut(Some(wlat + step), &wide);
        compare(&format!("1 degree lattice, latitude {step:+.0}"), &b, &o);
    }
}
